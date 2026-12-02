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
  createCampaign,
  getAllCampaigns,
  getCampaignById,
  updateCampaign,
  deleteCampaign,
  getCampaignFormConfig,
  toggleCampaignAvailability,
  getCampaignsByVendor
} = require("../../controllers/v1/campaignController"); 
const upload = require("../../middleware/upload");


// Get dynamic form configuration
router.get("/form-config", getCampaignFormConfig);

// Other Campaign routes
router.post("/", upload.diskUpload.single("campaignBanner"), createCampaign);
router.get("/", getAllCampaigns);
router.get("/vendor/:vendorId", auth, getCampaignsByVendor);
router.put("/:id", upload.diskUpload.single("campaignBanner"), updateCampaign);
router.patch("/:id", toggleCampaignAvailability); // New route for toggling status
router.delete("/delete/:id", deleteCampaign);

router.get("/:id", getCampaignById);
module.exports = router;