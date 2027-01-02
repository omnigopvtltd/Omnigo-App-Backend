// The one place that decides what a deal or campaign does to a price.
//
// A variation's price is the full price (it replaces the product's base price),
// and a cart line's price already includes its variations and add-ons.
// An offer's `allowedVariations` limits it to those options; empty means all.
const Product = require("../models/Product");
const Deal = require("../models/Deal");
const Campaign = require("../models/Campaign");
const Category = require("../models/Category");
const FoodCategories = require("../models/FoodCategories");
const { offerAppliesToVendor } = require("./offerScope");

// Sold as a bundle or applied to delivery, so they never discount one product.
const NOT_ITEM_DISCOUNTS = ["bogo_deal", "combo_deal", "free_delivery"];
const TIERS = ["specific_items", "category", "all_items"]; // most specific wins

const norm = (value) => String(value ?? "").trim().toLowerCase();
const num = (value) => Number(value) || 0;
const idOf = (value) => String(value?._id || value || "");
const typeOf = (offer) => offer.dealType || offer.campaignType;
const nameOf = (offer) => offer.dealName || offer.campaignName || "";

// ---------------------------------------------------------------- offers
async function loadLiveOffers() {
  const now = new Date();
  const live = {
    isActive: true,
    startDate: { $lte: now },
    endDate: { $gte: now },
  };
  const [deals, campaigns] = await Promise.all([
    Deal.find(live).lean(),
    Campaign.find(live).lean(),
  ]);
  const offers = [...deals, ...campaigns];

  const ids = offers.flatMap((o) => o.applicableCategories || []);
  const names = new Map();
  if (ids.length) {
    const query = { _id: { $in: ids } };
    const docs = await Promise.all([
      Category.find(query).lean(),
      FoodCategories.find(query).lean(),
    ]);
    docs.flat().forEach((c) => names.set(idOf(c), c.name || c.categoryName));
  }
  offers.forEach((offer) => {
    offer.categoryKeys = new Set(
      [
        ...(offer.applicableCategoryNames || []),
        ...(offer.applicableCategories || []).map((id) => names.get(idOf(id))),
      ]
        .map(norm)
        .filter(Boolean),
    );
  });
  return offers;
}

/** Offers that can discount this product, with the variations each allows. */
function offersForProduct(product, offers) {
  const vendorId = idOf(product.vendorId);
  if (!vendorId) return [];
  const category = norm(product.category?.name || product.category);
  const subcategory = norm(product.subcategory);

  const matches = [];
  for (const offer of offers) {
    if (NOT_ITEM_DISCOUNTS.includes(typeOf(offer))) continue;
    if (!offerAppliesToVendor(offer, vendorId)) continue;
    const tier = offer.appliesTo || "all_items";
    let allowed = [];
    if (tier === "specific_items") {
      const item = (offer.applicableProducts || []).find(
        (p) => idOf(p?.product || p) === idOf(product),
      );
      if (!item) continue;
      allowed = item.allowedVariations || [];
    } else if (tier === "category") {
      const keys = offer.categoryKeys || new Set();
      if (!keys.has(category) && !(subcategory && keys.has(subcategory))) continue;
    }
    matches.push({ offer, tier, allowed });
  }
  return matches;
}

// ---------------------------------------------------------------- variations
/** { size: "large" } from either variation shape the apps send. */
function readSelection(variations = []) {
  const selection = {};
  for (const v of variations || []) {
    const names = v.options?.length
      ? v.options.map((o) => o.name)
      : [v.option ?? v.selectedOption ?? v.name];
    // A group listing several options is the product's full list, not a choice.
    if (names.length === 1 && names[0]) selection[norm(v.title)] = norm(names[0]);
  }
  return selection;
}

/**
 * Whether the selection is one the offer allows. With `ignoreUnselected`,
 * groups not chosen yet are skipped (used to price one option on its own).
 */
function isCovered(product, allowed, selection, ignoreUnselected = false) {
  const byTitle = {};
  allowed.forEach((v) => {
    (byTitle[norm(v.title)] ??= new Set()).add(norm(v.selectedOption));
  });
  return Object.entries(byTitle).every(([title, options]) => {
    if (selection[title]) return options.has(selection[title]);
    if (ignoreUnselected) return true;
    const group = (product.variations || []).find((g) => norm(g.title) === title);
    return Boolean(group) && group.options.every((o) => options.has(norm(o.name)));
  });
}

// ---------------------------------------------------------------- discount
function discounted(offer, listPrice) {
  const details = offer.offerDetails || {};
  const value = num(details.discountValue);
  const type = details.discountType || "percentage";

  if (details.offerType === "special_price" && num(details.dealPrice) > 0) {
    return { price: num(details.dealPrice), tag: `Rs. ${details.dealPrice} SPECIAL` };
  }
  if (value <= 0) return null;
  if (type === "percentage") {
    const cap = num(details.maxDiscountAmount);
    const off = (listPrice * value) / 100;
    return {
      price: Math.max(0, Math.round(listPrice - (cap > 0 ? Math.min(off, cap) : off))),
      tag: `${value}% OFF`,
    };
  }
  return { price: Math.max(0, listPrice - value), tag: `Rs. ${value} OFF` };
}

function bestOffer(product, matches, listPrice, selection, ignoreUnselected) {
  for (const tier of TIERS) {
    let best = null;
    for (const match of matches) {
      if (match.tier !== tier) continue;
      if (!isCovered(product, match.allowed, selection, ignoreUnselected)) continue;
      const result = discounted(match.offer, listPrice);
      if (result && result.price < listPrice && (!best || result.price < best.price)) {
        best = { ...result, offer: match.offer };
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * What product screens show. `discountPrice` is for the base price; each
 * variation option gets its own `discountPrice`, because an offer may cover
 * only some of them.
 */
function applyOffersToProduct(product, offers = []) {
  const matches = offersForProduct(product, offers);
  const base = num(product.price);
  const ownPrice = num(product.discountPrice);

  // The base price belongs to whichever options cost the same as it.
  const baseSelection = {};
  (product.variations || []).forEach((group) => {
    const option = (group.options || []).find((o) => num(o.price) === base);
    if (option) baseSelection[norm(group.title)] = norm(option.name);
  });

  let best = bestOffer(product, matches, base, baseSelection, false);
  if (best && ownPrice > 0 && ownPrice <= best.price) best = null;

  let optionTag = null;
  let optionOffer = null;
  const discountedOptions = [];
  const variations = (product.variations || []).map((group) => ({
    ...group,
    options: (group.options || []).map((option) => {
      const price = num(option.price);
      const selection = { [norm(group.title)]: norm(option.name) };
      const offer = price > 0 ? bestOffer(product, matches, price, selection, true) : null;
      if (offer) {
        optionTag ??= offer.tag;
        optionOffer ??= offer.offer;
        discountedOptions.push(option.name);
      }
      return {
        ...option,
        discountPrice: offer ? offer.price : null,
        hasActiveDeal: Boolean(offer),
        tag: offer ? offer.tag : null,
      };
    }),
  }));

  let tag = best ? best.tag : null;
  if (!best && optionTag) {
    tag =
      discountedOptions.length <= 2
        ? `${optionTag} on ${discountedOptions.join(", ")}`
        : `${optionTag} on selected options`;
  }

  return {
    discountPrice: best ? best.price : ownPrice || base,
    hasActiveDeal: Boolean(best),
    hasVariationDeal: discountedOptions.length > 0,
    tag,
    appliesTo: best ? best.offer.appliesTo : undefined,
    offer: best ? best.offer : optionOffer,
    matchedOffers: matches.length,
    variations,
  };
}

// ---------------------------------------------------------------- cart lines
const addOnsPrice = (product, addOns = []) =>
  (addOns || []).reduce((sum, addOn) => {
    const known = (product.addOns || []).find((a) => norm(a.name) === norm(addOn.name));
    return sum + num(known ? known.price : addOn.price) * (num(addOn.quantity) || 1);
  }, 0);

/** The product's price for this selection before any offer. */
function listPriceFor(product, selection) {
  const sum = (product.variations || []).reduce((total, group) => {
    const chosen = selection[norm(group.title)];
    const option = (group.options || []).find((o) => norm(o.name) === chosen);
    return total + num(option?.price);
  }, 0);
  return sum || num(product.price);
}

function priceProductLine(item, product, offers) {
  const matches = offersForProduct(product, offers);
  // Lines no offer has touched keep the price they were added with.
  if (!matches.length && !item.offerPriced && !item.appliedOffer?.offerId) return null;

  const selection = readSelection(item.variations);
  const list = listPriceFor(product, selection);
  const extras = addOnsPrice(product, item.addOns);
  const hasSelection = Object.keys(selection).length > 0;
  const ownPrice = !hasSelection && num(product.discountPrice) ? num(product.discountPrice) : list;

  let best;
  if (hasSelection) {
    best = bestOffer(product, matches, list, selection, false);
  } else {
    const view = applyOffersToProduct(product, offers);
    best = view.hasActiveDeal ? { price: view.discountPrice, tag: view.tag, offer: view.offer } : null;
  }
  return {
    price: (best ? Math.min(best.price, ownPrice) : ownPrice) + extras,
    originalPrice: list + extras,
    offer: best && best.price < ownPrice ? best : null,
  };
}

const sameVariations = (a, b) => {
  const key = (list) =>
    JSON.stringify(
      (list || []).map((v) => [v.title, (v.options || []).map((o) => [o.name, num(o.price)])]),
    );
  return key(a) === key(b);
};

const describe = (entry, prefix = "") => ({
  title: `${prefix}${entry.quantity || 1}× ${entry.customItemName || "Item"}`,
  options: [
    { name: entry.allowedVariations.map((v) => v.selectedOption).join(", "), price: 0 },
  ],
});

class OfferError extends Error {}

/** Combo and BOGO lines: the offer itself is the item being bought. */
function priceBundleLine(item, offer, productsById, strict) {
  const details = offer.offerDetails || {};
  const type = typeOf(offer);

  if (type === "combo_deal" && num(details.dealPrice) > 0) {
    const lines = (details.itemsIncluded || [])
      .filter((entry) => entry.allowedVariations?.length)
      .map((entry) => describe(entry));
    return {
      price: num(details.dealPrice),
      originalPrice: num(details.originalPrice) || num(details.dealPrice),
      variations: lines.length ? lines : undefined,
    };
  }

  if (type === "bogo_deal") {
    const buy = (offer.applicableProducts || [])[0];
    const product = productsById.get(idOf(buy?.product));
    if (!product) return null;
    const allowed = buy.allowedVariations || [];
    const wanted = readSelection(item.variations);

    const chosen = [];
    for (const group of product.variations || []) {
      const title = norm(group.title);
      const options = (group.options || []).filter(
        (o) =>
          !allowed.some((a) => norm(a.title) === title) ||
          allowed.some((a) => norm(a.title) === title && norm(a.selectedOption) === norm(o.name)),
      );
      const limited = options.length < (group.options || []).length;
      const picked = options.find((o) => norm(o.name) === wanted[title]);
      const option = picked || (limited ? options[0] : null);
      if (strict && wanted[title] && !picked) {
        throw new OfferError(
          `${nameOf(offer)} is only for ${options.map((o) => o.name).join(", ")} ${product.name}`,
        );
      }
      if (option) {
        chosen.push({ title: group.title, options: [{ name: option.name, price: num(option.price) }] });
      }
    }
    const price = listPriceFor(product, readSelection(chosen)) * (num(details.buyQuantity) || 1);
    const free = details.freeItemId;
    const freeLine = free?.allowedVariations?.length ? [describe(free, "Free: ")] : [];
    return { price, originalPrice: price, variations: [...chosen, ...freeLine] };
  }
  return null;
}

/**
 * Brings cart or reorder items up to date with the live offers. Changes the
 * items in place and returns true when a price changed. `strict` throws an
 * OfferError when a deal is bought with a variation it does not cover.
 */
async function repriceItems(items, { strict = false } = {}) {
  const ids = (items || []).map((i) => i.productId).filter(Boolean);
  if (!ids.length) return false;
  const query = { _id: { $in: ids } };
  const [offers, products, deals, campaigns] = await Promise.all([
    loadLiveOffers(),
    Product.find(query).lean(),
    Deal.find(query).lean(),
    Campaign.find(query).lean(),
  ]);
  const productsById = new Map(products.map((p) => [idOf(p), p]));
  const bundlesById = new Map([...deals, ...campaigns].map((o) => [idOf(o), o]));
  const buyIds = [...bundlesById.values()]
    .map((o) => o.applicableProducts?.[0]?.product)
    .filter((id) => id && !productsById.has(idOf(id)));
  if (buyIds.length) {
    (await Product.find({ _id: { $in: buyIds } }).lean()).forEach((p) =>
      productsById.set(idOf(p), p),
    );
  }

  let changed = false;
  for (const item of items) {
    const key = idOf(item.productId);
    const bundle = bundlesById.get(key);
    const product = bundle ? null : productsById.get(key);
    const result = bundle
      ? priceBundleLine(item, bundle, productsById, strict)
      : product && priceProductLine(item, product, offers);

    if (result) {
      if (num(item.price) !== result.price) changed = true;
      item.price = result.price;
      item.originalPrice = result.originalPrice;
      item.offerPriced = true;
      item.appliedOffer = result.offer
        ? { offerId: result.offer.offer._id, name: nameOf(result.offer.offer), tag: result.offer.tag }
        : undefined;
      if (result.variations && !sameVariations(item.variations, result.variations)) {
        item.variations = result.variations;
      }
    }
    if (result || item.total == null) {
      const total = num(item.price) * (num(item.quantity) || 1);
      if (num(item.total) !== total) changed = true;
      item.total = total;
    }
  }
  return changed;
}

/**
 * Order totals come from the app. If a deal changed the cart's subtotal from
 * what the app counted, move the totals (and tax) by the same difference.
 */
function settleOrderTotals(items, totals) {
  const { subTotal, taxAmountOfUser, deliveryFeeWithTax, totalAmount } = totals;
  const cartSubtotal = items.reduce((sum, item) => sum + num(item.total), 0);
  const difference = cartSubtotal - num(subTotal);
  const dealSetPrice = items.some((item) => item.offerPriced);
  if (!dealSetPrice || !num(subTotal) || Math.abs(difference) < 1) {
    return { subTotal, taxAmountOfUser, deliveryFeeWithTax, totalAmount };
  }
  const tax = (difference * num(totals.salesAndServiceTaxForUser)) / 100;
  return {
    subTotal: cartSubtotal,
    taxAmountOfUser: num(taxAmountOfUser) + tax,
    deliveryFeeWithTax: num(deliveryFeeWithTax) + tax,
    totalAmount: num(totalAmount) + difference + tax,
  };
}

/** The cart stores a choice under `options`; some callers send it flat. */
const withOptions = (variations) =>
  (Array.isArray(variations) ? variations : []).map((v) => {
    const name = v.option ?? v.selectedOption ?? v.name;
    if (v.options?.length || !name) return v;
    return { title: v.title, price: v.price, options: [{ name, price: num(v.price) }] };
  });

/** Identifies a cart line, so the same choice merges and different ones don't. */
function selectionKey(variations = [], addOns = []) {
  const chosen = Object.entries(readSelection(variations)).map((pair) => pair.join("="));
  const extras = (addOns || []).map((a) => `+${norm(a.name)}x${num(a.quantity) || 1}`);
  return [...chosen.sort(), ...extras.sort()].join("|");
}

module.exports = {
  loadLiveOffers,
  applyOffersToProduct,
  repriceItems,
  settleOrderTotals,
  selectionKey,
  withOptions,
  OfferError,
};
