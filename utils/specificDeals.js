// Helpers for deals that apply to specific products (appliesTo: "specific_items")

// A BOGO or combo price covers a group of items, so it must not be used as the
// price of one product on its own
const GROUP_DEAL_TYPES = ["bogo_deal", "combo_deal"];

// applicableProducts holds { product: id }, a populated product, or a plain id
const getProductId = (item) => {
  const product = item?.product ?? item;
  return (product?._id ?? product)?.toString() ?? null;
};

const isSpecificDealForProduct = (deal, productId) =>
  deal.appliesTo === "specific_items" &&
  !GROUP_DEAL_TYPES.includes(deal.dealType || deal.campaignType) &&
  (deal.applicableProducts || []).some(
    (item) => getProductId(item) === productId?.toString(),
  );

// Query for deals on specific products that are running now
const activeSpecificDealsQuery = (now = new Date()) => ({
  isActive: true,
  appliesTo: "specific_items",
  dealType: { $nin: GROUP_DEAL_TYPES },
  startDate: { $lte: now },
  endDate: { $gte: now },
});

// Best (lowest) price for one product, or null when no deal lowers it
const getSpecificDealPrice = (product, deals = []) => {
  let best = null;

  deals.forEach((deal) => {
    if (!isSpecificDealForProduct(deal, product._id)) return;

    const offer = deal.offerDetails || {};
    const value = Number(offer.discountValue) || 0;
    let price = product.price;
    let tag = null;

    if (offer.offerType === "special_price" && offer.dealPrice > 0) {
      price = offer.dealPrice;
      tag = `Rs. ${offer.dealPrice} SPECIAL`;
    } else if (offer.discountType === "percentage" && value > 0) {
      price = Math.max(0, Math.round(product.price - (product.price * value) / 100));
      tag = `${value}% OFF`;
    } else if (offer.discountType === "fixed_amount" && value > 0) {
      price = Math.max(0, product.price - value);
      tag = `Rs. ${value} OFF`;
    }

    if (price < (best ? best.discountPrice : product.price)) {
      best = { discountPrice: price, hasActiveDeal: true, tag };
    }
  });

  return best;
};

module.exports = {
  getProductId,
  isSpecificDealForProduct,
  activeSpecificDealsQuery,
  getSpecificDealPrice,
};
