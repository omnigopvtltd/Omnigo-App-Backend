// Cart prices are always worked out here, from the database. The app only says
// which product, size, add-ons and quantity; any price it sends is ignored.
const Deal = require("../models/Deal");
const Campaign = require("../models/Campaign");
const Product = require("../models/Product");
const { priceSelection, PricingError } = require("./pricing");
const { getProductId, isSpecificDealForProduct } = require("./specificDeals");

const same = (a, b) =>
  String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

// Accepts { title, options: [{ name }] } (app format) or { title, option }
const readVariations = (product, variations) => {
  const groups = product.variations || [];

  return (Array.isArray(variations) ? variations : []).flatMap((v) => {
    const options = Array.isArray(v?.options) ? v.options : [];
    const title = v?.title || (groups.length === 1 ? groups[0].title : "");

    if (options.length > 1) {
      throw new PricingError(
        `Choose one ${title || "option"} for ${product.name}`,
        400,
        "BAD_VARIATION",
      );
    }

    const option = options[0]?.name ?? v?.option ?? v?.selectedOption;
    return option ? [{ title, option }] : [];
  });
};

// Price of the chosen size plus the chosen add-ons, before any deal
const priceChoice = (product, { variations, addOns } = {}) => {
  const chosen = readVariations(product, variations);
  const priced = priceSelection(
    {
      ...product,
      // Only the groups the customer chose, so nothing is added by default
      variations: (product.variations || []).filter((g) =>
        chosen.some((c) => same(c.title, g.title)),
      ),
    },
    {
      variations: chosen,
      addOns: (Array.isArray(addOns) ? addOns : []).filter((a) =>
        typeof a === "string" ? a : a?.name,
      ),
    },
  );

  return {
    itemPrice: priced.unit - priced.addOnsTotal,
    addOnsTotal: priced.addOnsTotal,
    hasSize: priced.selectedVariations.some((v) => v.price > 0),
    variations: priced.selectedVariations.map((v) => ({
      title: v.title,
      options: [{ name: v.option, price: v.price }],
    })),
    addOns: priced.selectedAddOns,
  };
};

// A deal saved for certain sizes must not discount the other sizes
const dealCoversSize = (deal, productId, variations) => {
  const entry = (deal.applicableProducts || []).find(
    (item) => getProductId(item) === String(productId),
  );
  const sizes = entry?.allowedVariations || [];

  return (
    sizes.length === 0 ||
    sizes.some((s) =>
      variations.some(
        (v) =>
          same(v.title, s.title) && same(v.options[0].name, s.selectedOption),
      ),
    )
  );
};

// Same deals the product pages use
const loadActivePromos = async () => {
  const now = new Date();
  const running = (appliesTo) => ({
    isActive: true,
    appliesTo: { $in: appliesTo },
    startDate: { $lte: now },
    endDate: { $gte: now },
  });

  const [deals, campaigns] = await Promise.all([
    Deal.find(running(["all_items", "category", "specific_items"]))
      .populate("applicableCategories", "name")
      .lean(),
    Campaign.find(running(["all_items", "category"]))
      .populate("applicableCategories", "name")
      .lean(),
  ]);

  return [...deals, ...campaigns];
};

// applyDeal is the product controller's own helper, so the cart and the product
// pages always agree on the deal
const priceProduct = async (product, selection, promos, applyDeal) => {
  const choice = priceChoice(product, selection);
  const fullPrice = choice.hasSize ? choice.itemPrice : Number(product.price) || 0;

  const deal = await applyDeal(
    { ...product, price: fullPrice },
    promos.filter(
      (p) =>
        !isSpecificDealForProduct(p, product._id) ||
        dealCoversSize(p, product._id, choice.variations),
    ),
  );
  const itemPrice = deal.hasActiveDeal ? deal.discountPrice : choice.itemPrice;

  return {
    price: itemPrice + choice.addOnsTotal,
    originalPrice: fullPrice + choice.addOnsTotal,
    variations: choice.variations,
    addOns: choice.addOns,
  };
};

// Price of a deal or campaign that is added to the cart as one item
const priceOffer = async (promo, selection = {}) => {
  const name = promo.dealName || promo.campaignName || "This deal";
  const now = new Date();
  if (!promo.isActive || promo.startDate > now || promo.endDate < now) {
    throw new PricingError(`${name} is not available right now`, 400, "DEAL_INACTIVE");
  }

  const offer = promo.offerDetails || {};
  const type = promo.dealType || promo.campaignType;

  // Combo or special price: the deal has its own fixed price
  if (offer.offerType === "special_price" && offer.dealPrice > 0) {
    const allowed = (offer.itemsIncluded || []).flatMap((i) => i.allowedAddOns || []);
    const addOns = priceSelection(
      { name, price: offer.dealPrice, addOns: allowed },
      { addOns: selection.addOns },
    );
    return {
      price: addOns.unit,
      originalPrice: (offer.originalPrice || offer.dealPrice) + addOns.addOnsTotal,
      // Kept so the kitchen sees the choice; the price is already in the combo
      variations: (Array.isArray(selection.variations) ? selection.variations : []).map(
        (v) => ({
          title: v.title,
          options: (v.options || []).map((o) => ({ name: o.name, price: 0 })),
        }),
      ),
      addOns: addOns.selectedAddOns,
    };
  }

  // Other deals only have a price when they are for one known product
  const items = promo.appliesTo === "specific_items" ? promo.applicableProducts || [] : [];
  const product =
    items.length === 1
      ? await Product.findById(getProductId(items[0])).lean()
      : null;
  if (!product) {
    throw new PricingError(`Choose a product from ${name}`, 400, "CHOOSE_PRODUCT");
  }

  // When the deal is for a single size, that size is used if none was sent
  const sizes = items[0].allowedVariations || [];
  const sent = readVariations(product, selection.variations);
  const choice = priceChoice(product, {
    variations: sent.length || sizes.length !== 1 ? sent : sizes,
    addOns: selection.addOns,
  });
  if (!dealCoversSize(promo, product._id, choice.variations)) {
    throw new PricingError(`${name} is not available for this size`, 400, "BAD_VARIATION");
  }

  const fullPrice = choice.hasSize ? choice.itemPrice : Number(product.price) || 0;
  const value = Number(offer.discountValue) || 0;
  let itemPrice;

  if (type === "bogo_deal") {
    // The customer pays for the items they buy; the others are free
    itemPrice = choice.itemPrice * (Number(offer.buyQuantity) || 1);
  } else if (offer.discountType === "percentage" && value > 0) {
    itemPrice = Math.max(0, Math.round(fullPrice - (fullPrice * value) / 100));
  } else if (offer.discountType === "fixed_amount" && value > 0) {
    itemPrice = Math.max(0, fullPrice - value);
  } else {
    throw new PricingError(`Price is not available for ${name}`, 409, "NO_PRICE");
  }

  return {
    price: itemPrice + choice.addOnsTotal,
    originalPrice:
      (type === "bogo_deal" ? itemPrice : fullPrice) + choice.addOnsTotal,
    variations: choice.variations,
    addOns: choice.addOns,
  };
};

// Two cart lines are the same only when product, size, add-ons and serving match
const optionsKey = (variations = []) =>
  variations
    .map((v) => `${v.title}=${v.options?.[0]?.name ?? ""}`.toLowerCase())
    .sort()
    .join("|");

const cartLineKey = (item) =>
  [
    item.itemType || "product",
    String(item.productId),
    item.serving || "full",
    optionsKey(item.variations),
    (item.addOns || []).map((a) => String(a.name).toLowerCase()).sort().join("|"),
  ].join("#");

// Finds the line to update: by cart line id, else by product (and size if sent)
const findCartLine = (cart, { cartItemId, productId, variations }) => {
  const lineId = String(cartItemId || productId);
  const byId = cart.items.find((i) => i._id?.toString() === lineId);
  if (byId || cartItemId) return byId;

  let lines = cart.items.filter((i) => i.productId?.toString() === String(productId));
  if (Array.isArray(variations) && variations.length > 0) {
    lines = lines.filter((i) => optionsKey(i.variations) === optionsKey(variations));
  }
  if (lines.length > 1) {
    throw new PricingError(
      "This product is in the cart more than once. Send cartItemId to choose which one.",
      400,
      "CHOOSE_CART_ITEM",
    );
  }
  return lines[0];
};

module.exports = {
  PricingError,
  loadActivePromos,
  priceProduct,
  priceOffer,
  cartLineKey,
  findCartLine,
};
