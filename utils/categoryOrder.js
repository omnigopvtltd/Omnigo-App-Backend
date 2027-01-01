// Display order of the food categories. Categories that are not listed here
// (for example new ones) are shown between FIRST_SLUGS and LAST_SLUGS.
const FIRST_SLUGS = ["fast-food", "bakery", "desi-home-kitchen", "sweets-and-desserts", "beverages"];
const LAST_SLUGS = ["chinese", "bbq-grill", "others"];

// Categories shown under Mart
const MART_SLUGS = ["grocery", "stationary"];

// Categories shown under Pharmacy only
const PHARMACY_SLUGS = ["medicine", "pharmacy"];

// Everything that does not belong under Food
const NON_FOOD_SLUGS = [...MART_SLUGS, ...PHARMACY_SLUGS];

// Left out of the customer app's Food list
// (the app already leaves out grocery by itself)
const HIDDEN_FROM_FOOD_SLUGS = ["stationary", ...PHARMACY_SLUGS];

// Returns the list in display order. sortOrder is set to match, so clients that
// sort by sortOrder get the same order. Nothing is written to the database.
const orderFoodCategories = (list = [], slugField = "categorySlug") => {
  const items = list.map((item) =>
    typeof item.toObject === "function" ? item.toObject() : item,
  );
  const rank = (item, index) => {
    const first = FIRST_SLUGS.indexOf(item[slugField]);
    if (first !== -1) return first + 1;
    const last = LAST_SLUGS.indexOf(item[slugField]);
    if (last !== -1) return 1001 + last;
    return 101 + index;
  };

  return items
    .map((item, index) => ({ ...item, sortOrder: rank(item, index) }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
};

module.exports = { MART_SLUGS, NON_FOOD_SLUGS, HIDDEN_FROM_FOOD_SLUGS, orderFoodCategories };
