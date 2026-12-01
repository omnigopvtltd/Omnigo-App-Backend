const router = require("express").Router();
const auth = require("../../middleware/authMiddleware");

const {
  toggleFavorite,
  getFavorites,
  removeFavorite,
  checkFavorite,
  getAllFavorites,
} = require("../../controllers/v1/wishlistController");

// POST /api/wishlist/toggle - Add/Remove favorite toggle
router.patch("/toggle", auth, toggleFavorite);

// GET /api/wishlist - Fetch all user favorites
router.get("/", auth, getFavorites);

// Saare favorites ek sath fetch karne ke liye
router.get("/all", auth, getAllFavorites);

// DELETE /api/wishlist/:productId (or /remove/:productId) - Remove favorite directly
router.delete("/remove/:productId", auth, removeFavorite);

// GET /api/wishlist/check/:productId - Check if a specific product is favorited
router.get("/check/:productId", auth, checkFavorite);

module.exports = router;