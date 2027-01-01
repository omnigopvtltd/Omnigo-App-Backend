const FoodCategory = require("../models/FoodCategories");
const { getCandidateSlugs } = require("../utils/categoryMatch");
const { MART_SLUGS, HIDDEN_FROM_FOOD_SLUGS, orderFoodCategories } = require("../utils/categoryOrder");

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
    const { categorySlug, status, search, page, limit } = req.query;

    const query = {};

    if (categorySlug === "grocery") {
      query.categorySlug = { $in: MART_SLUGS };
    } else if (categorySlug) {
      const slugs = getCandidateSlugs(categorySlug);
      query.categorySlug = { $in: slugs.length ? slugs : [categorySlug.trim().toLowerCase()] };
    }

    // Customers see these under Mart or Pharmacy, not in the Food list
    if (req.user?.role === "user" && !categorySlug && !search) {
      query.categorySlug = { $nin: HIDDEN_FROM_FOOD_SLUGS };
    }

    if (status && status !== "all") {
      if (status === "featured") {
        query.isFeatured = true;
      } else {
        query.status = status;
      }
    }

    if (search && search.trim() !== "") {
      const regex = new RegExp(search.trim(), "i");
      query.$or = [
        { categoryName: regex },
        { categorySlug: regex },
        { description: regex },
        { "subCategories.name": regex },
      ];
    }

    const sort = { sortOrder: 1, createdAt: -1 };
    const shouldPaginate = page !== undefined || limit !== undefined;

    if (shouldPaginate) {
      const pageNum = Math.max(parseInt(page, 10) || 1, 1);
      const limitNum = Math.max(parseInt(limit, 10) || 10, 1);
      const skip = (pageNum - 1) * limitNum;

      // Order the full list first so every page follows the same order
      const ordered = orderFoodCategories(await FoodCategory.find(query).sort(sort));
      const total = ordered.length;
      const categories = ordered.slice(skip, skip + limitNum);

      return res.status(200).json({
        success: true,
        count: categories.length,
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum) || 1,
        data: categories,
      });
    }

    const categories = orderFoodCategories(await FoodCategory.find(query).sort(sort));

    return res.status(200).json({
      success: true,
      count: categories.length,
      total: categories.length,
      page: 1,
      totalPages: 1,
      data: categories,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
// ==========================================
// CATEGORY CONTROLLERS
// ==========================================

exports.getAllCategoriesWithSubCategories = async (req, res) => {
  try {
    const { categorySlug } = req.query;

    const query = {};

    if (categorySlug === "grocery") {
      query.categorySlug = { $in: MART_SLUGS };
    } else if (categorySlug) {
      const slugs = getCandidateSlugs(categorySlug);
      query.categorySlug = { $in: slugs.length ? slugs : [categorySlug.trim().toLowerCase()] };
    }

    // Customers see these under Mart or Pharmacy, not in the Food list
    if (req.user?.role === "user" && !categorySlug) {
      query.categorySlug = { $nin: HIDDEN_FROM_FOOD_SLUGS };
    }

    // 1. Select required fields from MongoDB
    const categories = await FoodCategory.find(query)
      .sort({
        sortOrder: 1,
        createdAt: -1,
      })
      .select("_id categoryName categorySlug sortOrder subCategories._id subCategories.name subCategories.slug");

    // 2. Clean & format response payload
    const formattedCategories = orderFoodCategories(categories).map((cat) => ({
      _id: cat._id,
      categoryName: cat.categoryName,
      categorySlug: cat.categorySlug,
      subCategories: (cat.subCategories || []).map((sub) => ({
        _id: sub._id,
        name: sub.name,
        slug: sub.slug,
      })),
    }));

    return res.status(200).json({
      success: true,
      count: formattedCategories.length,
      data: formattedCategories,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getCategoryById = async (req, res) => {
  try {
    const category = await FoodCategory.findById(req.params.id);
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    res.status(200).json({ success: true, data: category });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

exports.createCategory = async (req, res) => {
  try {
    const rawName = (req.body.categoryName || "").trim();
    if (!rawName) {
      return res
        .status(400)
        .json({ success: false, message: "Category name is required" });
    }

    const duplicate = await FoodCategory.findOne({
      categoryName: { $regex: new RegExp(`^${escapeRegex(rawName)}$`, "i") },
    });
    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: `Category "${rawName}" already exists`,
      });
    }

    // The admin form always sends sortOrder 0, which would show the new category
    // first, so place it after the existing ones instead.
    let sortOrder = Number(req.body.sortOrder) || 0;
    if (!sortOrder) {
      const last = await FoodCategory.findOne()
        .sort({ sortOrder: -1 })
        .select("sortOrder")
        .lean();
      sortOrder = (last?.sortOrder || 0) + 1;
    }

    const category = new FoodCategory({
      ...req.body,
      categoryName: rawName,
      sortOrder,
    });
    await category.save();
    emitSocketEvent(req, "category:created", category);
    res.status(201).json({ success: true, data: category });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateCategory = async (req, res) => {
  try {
    const category = await FoodCategory.findById(req.params.id);
    if (!category)
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });

    if (req.body.categoryName !== undefined) {
      const rawName = String(req.body.categoryName).trim();
      if (!rawName) {
        return res
          .status(400)
          .json({ success: false, message: "Category name cannot be empty" });
      }
      const duplicate = await FoodCategory.findOne({
        _id: { $ne: req.params.id },
        categoryName: { $regex: new RegExp(`^${escapeRegex(rawName)}$`, "i") },
      });
      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: `Category "${rawName}" already exists`,
        });
      }
      req.body.categoryName = rawName;
    }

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
    const category = await FoodCategory.findByIdAndDelete(req.params.id);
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
    await FoodCategory.bulkWrite(bulkOps);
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
    const categories = await FoodCategory.find(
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
    const category = await FoodCategory.findById(req.params.categoryId);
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
    const category = await FoodCategory.findOne(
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
    const category = await FoodCategory.findById(categoryId);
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
    const category = await FoodCategory.findOne({ "subCategories._id": subId });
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
    const category = await FoodCategory.findOne({ "subCategories._id": subId });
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
