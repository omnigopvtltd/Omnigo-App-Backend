// const express = require("express");
// const router = express.Router();
// const {
//   getDeals,
//   createDeal,
//   updateDealStatus,
//   getDealsByRestaurantId,
//   getDailyDeals,
//   getDealsById,
//   getDealDetails,
// } = require("../controllers/dealController");
// const auth = require("../../middleware/authMiddleware");

// router.get("/", getDeals);
// router.get("/daily", getDailyDeals);
// router.get("/:id", getDealsById);
// router.get("/deal-details/:id", getDealDetails);
// router.post("/create",  createDeal);
// router.get("/restaurant/:restaurantId", getDealsByRestaurantId);
// router.patch("/:id/status", updateDealStatus);

// module.exports = router;

// // import { io } from "socket.io-client";

// // const socket = io("http://YOUR_BACKEND_URL");

// // // Listen for new deals published dynamically
// // socket.on("newDealPublished", (data) => {
// //   console.log("New Deal Alert:", data.deal);
// //   // Prepend new deal to banner slider state array:
// //   // setBanners(prev => [data.deal, ...prev]);
// // });

// // // Listen for deal expiration/removal
// // socket.on("dealStatusChanged", (data) => {
// //   if (!data.isActive) {
// //     // Remove expired deal from banner slider state:
// //     // setBanners(prev => prev.filter(deal => deal._id !== data.dealId));
// //   }
// // });

// const express = require("express");
// const router = express.Router();
// const auth = require("../../middleware/authMiddleware");
// const role = require("../../middleware/rolemiddleware");
// const {
//   createCampaign,
//   getAllCampaigns,
//   getCampaignById,
//   updateCampaign,
//   deleteCampaign,
// } = require("../controllers/campaignController");

// router.get("/", auth, role("admin"), getAllCampaigns);
// router.post("/create", auth, role("admin"), createCampaign);
// router.get("/:id", auth, role("admin"), getCampaignById);
// router.put("/update/:id", auth, role("admin"), updateCampaign);
// router.delete("/delete/:id", auth, role("admin"), deleteCampaign);

// module.exports = router;

const express = require("express");
const router = express.Router();
const auth = require("../../middleware/authMiddleware");
const role = require("../../middleware/rolemiddleware");
const {
  createDeal,
  getAllDeals,
  getDealById,
  updateDeal,
  deleteDeal,
  toggleDealAvailability,
  getDealFormConfig,
  getAllVendorDeals
} = require("../../controllers/v1/dealController");
const upload = require("../../middleware/upload");

// Customers and vendors can read offers; only admins can change them
const adminOnly = [auth, role("admin", "superadmin")];

// Get dynamic form configuration
router.get("/form-config", getDealFormConfig);

// Other Deal routes
router.post("/", adminOnly, upload.diskUpload.single("dealBanner"), createDeal);
router.get("/", getAllDeals);
router.put("/:id", adminOnly, upload.diskUpload.single("dealBanner"), updateDeal);
router.patch("/:id", adminOnly, toggleDealAvailability); // New route for toggling status
router.delete("/delete/:id", adminOnly, deleteDeal);

router.get("/vendor/:vendorId", getAllVendorDeals);
router.get("/:id", getDealById);

module.exports = router;
