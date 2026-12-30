const express = require("express");
const router = express.Router();
const auth = require("../middleware/authMiddleware");
const role = require("../middleware/rolemiddleware");
const {
  getAllCategories,
  createCategory,
  reorderCategories,
  getCategoryById,
  updateCategory,
  deleteCategory,
  getAllSubCategories,
  getSubCategoriesByCategory,
  getSubCategoryById,
  createSubCategory,
  updateSubCategory,
  deleteSubCategory,
  getAllCategoriesWithSubCategories,
} = require("../controllers/foodCategoryController");
const upload = require("../middleware/upload");

// Category Routes
router.get("/", auth, getAllCategories);
router.get("/with-subcategories", auth, getAllCategoriesWithSubCategories);
router.post("/create", auth, role("admin"), upload.memoryUpload.fields([
  { name: "image", maxCount: 1 },
  { name: "icon", maxCount: 1 },
]), createCategory);
router.put("/reorder", auth, role("admin"), reorderCategories);

// Sub-Category Routes
router.get("/subcategories", auth, getAllSubCategories);
router.post("/create/subcategories", auth, role("admin"), upload.memoryUpload.fields([
  { name: "image", maxCount: 1 },
]), createSubCategory);
router.get("/:categoryId/subcategories", auth, getSubCategoriesByCategory);
router.get("/subcategories/:subId", auth, getSubCategoryById);
router.put("/update/subcategories/:subId", auth, role("admin"), upload.memoryUpload.fields([
  { name: "image", maxCount: 1 },
]), updateSubCategory);
router.delete("/delete/:id", auth, role("admin"), deleteCategory);
router.delete("/delete/subcategories/:subId", auth, role("admin"), deleteSubCategory);

router.put("/update/:id", auth, role("admin"), upload.memoryUpload.fields([
  { name: "image", maxCount: 1 },
  { name: "icon", maxCount: 1 },
]), updateCategory);
router.get("/:id", auth, getCategoryById);
module.exports = router;