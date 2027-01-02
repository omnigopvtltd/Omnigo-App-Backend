const express = require("express");
const router = express.Router();
const auth = require("../middleware/authMiddleware");
const role = require("../middleware/rolemiddleware");
const { memoryUpload } = require("../middleware/upload");
const {
  listVendors,
  getVendor,
  createVendor,
  updateVendor,
} = require("../controllers/adminVendorController");

const files = (req, res, next) =>
  memoryUpload.any()(req, res, (err) =>
    err ? res.status(400).json({ success: false, message: err.message }) : next(),
  );

router.use(auth, role("admin"));

router.get("/", listVendors);
router.post("/", files, createVendor);
router.get("/:id", getVendor);
router.put("/:id", files, updateVendor);

module.exports = router;
