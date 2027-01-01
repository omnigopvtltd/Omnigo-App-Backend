const Category = require("../../models/Category");
const FoodCategories = require("../../models/FoodCategories");
const { getCandidateSlugs } = require("../../utils/categoryMatch");
const { MART_SLUGS, orderFoodCategories } = require("../../utils/categoryOrder");

// Helper to broadcast socket events safely
const emitSocketEvent = (req, event, payload) => {
  const io = req.app.get("io");
  if (io) io.emit(event, payload);
};

// ==========================================
// CATEGORY CONTROLLERS
// ==========================================

exports.getAllCategories = async (req, res) => {
  try {
    const { categorySlug } = req.query;

    const query = {};

    if (categorySlug === "grocery") {
      query.categorySlug = { $in: ["grocery"] };
    } 
    else if (categorySlug) {
      query.categorySlug = categorySlug;
    }

    const categories = await Category.find(query).sort({
      sortOrder: 1,
      createdAt: -1,
    });

    // The admin panel saves categories in FoodCategories, so add the ones missing
    // from "Food" and "Mart" to the response (nothing is written to the database).
    const data = categories.map((category) => category.toObject());
    const food = data.find((category) => category.categorySlug === "food");
    const mart = data.find((category) => category.categorySlug === "mart");

    if (food || mart) {
      const saved = await FoodCategories.find({ status: { $ne: "inactive" } })
        .sort({ sortOrder: 1, createdAt: -1 })
        .select("-subCategories")
        .lean();

      const slugsOf = (name, slug) => [
        ...getCandidateSlugs(name),
        ...getCandidateSlugs(slug),
      ];
      const isMart = (item) => MART_SLUGS.includes(item.categorySlug);

      const withMissing = (subCategories = [], items) => {
        const used = new Set(subCategories.flatMap((sub) => slugsOf(sub.name, sub.slug)));
        const missing = items.filter(
          (item) => !slugsOf(item.categoryName, item.categorySlug).some((slug) => used.has(slug)),
        );

        return [
          ...subCategories,
          ...missing.map((item) => ({
            _id: item._id,
            name: item.categoryName,
            slug: item.categorySlug,
            image: item.image || "",
            icon: item.icon || "",
            description: item.description || "",
            sortOrder: item.sortOrder || 100,
            status: item.status,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          })),
        ];
      };

      if (food) {
        food.subCategories = orderFoodCategories(
          withMissing(food.subCategories, saved.filter((item) => !isMart(item))),
          "slug",
        );
      }
      if (mart) {
        mart.subCategories = withMissing(mart.subCategories, saved.filter(isMart));
      }
    }

    return res.status(200).json({ 
      success: true, 
      count: data.length,
      data 
    });
  } catch (error) {
    return res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
};

exports.AllCategoriesWithoutSubCategories = async (req, res) => {
  try {
    const { categorySlug } = req.query;

    const query = {};

    if (categorySlug === "grocery") {
      query.categorySlug = { $in: ["grocery"] };
    } 
    else if (categorySlug) {
      query.categorySlug = categorySlug;
    }

    const categories = await Category.find(query).sort({
      sortOrder: 1,
      createdAt: -1,
    }).select("-subCategories"); // Exclude subCategories field

    return res.status(200).json({ 
      success: true, 
      count: categories.length,
      data: categories 
    });
  } catch (error) {
    return res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
};

exports.getCategoryById = async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    res.status(200).json({ success: true, data: category });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createCategory = async (req, res) => {
  try {
    const category = new Category(req.body);
    await category.save();
    emitSocketEvent(req, "category:created", category);
    res.status(201).json({ success: true, data: category });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateCategory = async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });

    Object.assign(category, req.body);
    await category.save();
    emitSocketEvent(req, "category:updated", category);
    res.status(200).json({ success: true, data: category });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteCategory = async (req, res) => {
  try {
    const category = await Category.findByIdAndDelete(req.params.id);
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    emitSocketEvent(req, "category:deleted", { id: req.params.id });
    res.status(200).json({ success: true, message: "Category deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.reorderCategories = async (req, res) => {
  try {
    const { orderedIds } = req.body; // Array of IDs in new order
    const bulkOps = orderedIds.map((id, index) => ({
      updateOne: {
        filter: { _id: id },
        update: { sortOrder: index },
      },
    }));
    await Category.bulkWrite(bulkOps);
    emitSocketEvent(req, "categories:reordered", { orderedIds });
    res
      .status(200)
      .json({ success: true, message: "Categories reordered successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==========================================
// SUB-CATEGORY CONTROLLERS
// ==========================================

exports.getAllSubCategories = async (req, res) => {
  try {
    const categories = await Category.find(
      {},
      "subCategories categoryName",
    );
    const allSubCategories = categories.flatMap((cat) =>
      cat.subCategories.map((sub) => ({
        ...sub.toObject(),
        parentCategoryId: cat._id,
        parentCategoryName: cat.categoryName,
      })),
    );
    res.status(200).json({ success: true, data: allSubCategories });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getSubCategoriesByCategory = async (req, res) => {
  try {
    const category = await Category.findById(req.params.categoryId);
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    res.status(200).json({ success: true, data: category.subCategories });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getSubCategoryById = async (req, res) => {
  try {
    const category = await Category.findOne(
      { "subCategories._id": req.params.subId },
      { "subCategories.$": 1, categoryName: 1 },
    );
    if (!category || !category.subCategories.length) {
      return res
        .status(404)
        .json({ success: false, message: "Sub-category not found" });
    }
    res.status(200).json({ success: true, data: category.subCategories[0] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createSubCategory = async (req, res) => {
  try {
    const { categoryId, ...subData } = req.body;
    
    const category = await Category.findById(categoryId);
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Parent Category not found" });

    category.subCategories.push(subData);
    await category.save();
    const createdSub =
      category.subCategories[category.subCategories.length - 1];

    emitSocketEvent(req, "subcategory:created", {
      categoryId,
      subCategory: createdSub,
    });
    res.status(201).json({ success: true, data: createdSub });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateSubCategory = async (req, res) => {
  try {
    const { subId } = req.params;
    const category = await Category.findOne({ "subCategories._id": subId });
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Sub-category not found" });

    const sub = category.subCategories.id(subId);
    Object.assign(sub, req.body);
    await category.save();

    emitSocketEvent(req, "subcategory:updated", {
      categoryId: category._id,
      subCategory: sub,
    });
    res.status(200).json({ success: true, data: sub });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteSubCategory = async (req, res) => {
  try {
    const { subId } = req.params;
    const category = await Category.findOne({ "subCategories._id": subId });
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Sub-category not found" });

    category.subCategories.pull(subId);
    await category.save();

    emitSocketEvent(req, "subcategory:deleted", {
      categoryId: category._id,
      subId,
    });
    res.status(200).json({ success: true, message: "Sub-category deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
