// Display order of the food categories. Categories that are not listed here
// (for example new ones) are shown between FIRST_SLUGS and LAST_SLUGS.
const FIRST_SLUGS = ["fast-food", "bakery", "desi-home-kitchen", "sweets-and-desserts", "beverages"];
const LAST_SLUGS = ["chinese", "bbq-grill", "others"];

// Categories shown under Mart
const MART_SLUGS = ["grocery", "stationary", "medicine", "pharmacy"];

// Mart categories the customer app must not show under Food
// (the app already leaves out grocery by itself)
const HIDDEN_FROM_FOOD_SLUGS = ["stationary", "medicine", "pharmacy"];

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

module.exports = { MART_SLUGS, HIDDEN_FROM_FOOD_SLUGS, orderFoodCategories };
