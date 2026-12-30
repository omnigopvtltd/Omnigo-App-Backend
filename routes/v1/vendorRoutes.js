const express = require("express");
const router = express.Router();

// Middleware to authenticate JWT token
const auth = require("../../middleware/authMiddleware");
const role = require("../../middleware/rolemiddleware");
const {
  validateSignup,
  resetPassword,
  forgotPassword,
  login,
  googleLogin,
  facebookLogin,
  sendOTP,
  verifyOTP,
  signup,
  register,
  updateVendorProfile,
  vendorMenu,
  vendorsMenu,
  getVendorPerformance,
  getVendorDashboardOverview,
  getVendorProfile,
  toggleRushMode,
  getAllVendorBrands,
  getAllHomeChefs,
  getHomeChefById,
  getVendorById,
  getVendorCategories,
  getVendorBranchById,
  getAllVendors,
  vendorMenuProducts,
  updateVendor,
  updateVendorStatus,
  deleteVendor,
  getVendors,
  vendorSocialLogin,
  deleteAccount,
  toggleAvailability,
  firebaseToken,
  updateFcmToken,
} = require("../../controllers/v1/vendorController");
const { saveFcmToken } = require("../../controllers/v1/vendorController");
const upload = require("../../middleware/upload");

router.get("/", auth, getVendors);
router.get("/all-vendors", auth, getAllVendors);
router.get("/dashboard/overview", auth, getVendorDashboardOverview);
router.get("/vendor-menu", auth, vendorsMenu);
router.get("/vendor-performance", auth, getVendorPerformance);
router.get("/vendor-profile", auth, getVendorProfile);
router.get("/brands", auth, getAllVendorBrands);
router.get("/home-chefs", auth, getAllHomeChefs);
router.get("/categories", auth, getVendorCategories);

router.post(
  "/signup",
  // upload.fields([
  //   { name: "logo", maxCount: 1 },
  //   { name: "coverImage", maxCount: 1 },
  //   { name: "profilePicture", maxCount: 1 },
  //   { name: "cnicFrontPicture", maxCount: 1 },
  //   { name: "cnicBackPicture", maxCount: 1 },
  //   { name: "incorporationCertificate", maxCount: 1 },
  //   { name: "foodSafetyLicense", maxCount: 1 },
  //   { name: "ntnCertificate", maxCount: 1 },
  // ]),
  validateSignup,
  signup,
);
router.post(
  "/register",
  // upload.array([
  //   { name: "logo", maxCount: 1 },
  //   { name: "coverImage", maxCount: 1 },
  //   { name: "profilePicture", maxCount: 1 },
  //   { name: "cnicFrontPicture", maxCount: 1 },
  //   { name: "cnicBackPicture", maxCount: 1 },
  //   { name: "incorporationCertificate", maxCount: 1 },
  //   { name: "foodSafetyLicense", maxCount: 1 },
  //   { name: "ntnCertificate", maxCount: 1 },
  // ]),
  upload.diskUpload.fields([
    { name: "logo", maxCount: 1 },
    { name: "coverImage", maxCount: 1 },
    { name: "profilePicture", maxCount: 1 },
    { name: "cnicFrontPicture", maxCount: 1 },
    { name: "cnicBackPicture", maxCount: 1 },
    { name: "incorporationCertificate", maxCount: 1 },
    { name: "foodSafetyLicense", maxCount: 1 },
    { name: "ntnCertificate", maxCount: 1 },
  ]),
  validateSignup,
  auth,
  register,
);
router.post("/login", login);

router.post("/social-login", vendorSocialLogin);
router.post("/google-login", googleLogin);
// router.post("/facebook-login", facebookLogin);
router.get("/firebase-token", auth,  firebaseToken);

router.post("/send-otp", sendOTP);
router.post("/verify-otp", verifyOTP);

router.post("/forgot-password", forgotPassword);
 router.post("/reset-password", resetPassword);
 router.delete("/delete-account", auth, deleteAccount);

router.post("/save-fcm-token", auth, saveFcmToken);
router.post("/update-fcm-token", auth, updateFcmToken);
router.put(
  "/complete-profile",
  upload.diskUpload.fields([
    { name: "logo", maxCount: 1 },
    { name: "coverImage", maxCount: 1 },
    { name: "profilePicture", maxCount: 1 },
    { name: "cnicFrontPicture", maxCount: 1 },
    { name: "cnicBackPicture", maxCount: 1 },
    { name: "incorporationCertificate", maxCount: 1 },
    { name: "foodSafetyLicense", maxCount: 1 },
    { name: "ntnCertificate", maxCount: 1 },
  ]),
  auth,
  updateVendor,
);


router.put(
  "/vendor-profile/update",
 upload.diskUpload.fields([
    { name: "logo", maxCount: 1 },
    { name: "coverImage", maxCount: 1 },
    { name: "profilePicture", maxCount: 1 },
    { name: "cnicFrontPicture", maxCount: 1 },
    { name: "cnicBackPicture", maxCount: 1 },
    { name: "incorporationCertificate", maxCount: 1 },
    { name: "foodSafetyLicense", maxCount: 1 },
    { name: "ntnCertificate", maxCount: 1 },
  ]),
  auth,
  updateVendorProfile,
);
router.put(
  "/update/:id",
  upload.diskUpload.fields([
    { name: "logo", maxCount: 1 },
    { name: "coverImage", maxCount: 1 },
    { name: "profilePicture", maxCount: 1 },
    { name: "cnicFrontPicture", maxCount: 1 },
    { name: "cnicBackPicture", maxCount: 1 },
    { name: "incorporationCertificate", maxCount: 1 },
    { name: "foodSafetyLicense", maxCount: 1 },
    { name: "ntnCertificate", maxCount: 1 },
  ]),
  auth,
  updateVendor,
);

router.patch("/update/:id/status", auth, updateVendorStatus);
router.patch("/toggle-rushmode", auth, toggleRushMode);
router.patch("/toggle-availability", auth, toggleAvailability);

router.delete("/delete/:id", auth, role("admin"), deleteVendor);


router.get("/vendor-menu/:vendorId", auth, vendorMenu);
router.get("/vendor-menu-products/:vendorId", auth, vendorMenuProducts);
router.get("/vendor-branches/:vendorId", auth, getVendorBranchById);

router.get("/home-chef/:id", auth, getHomeChefById);
router.get("/:id", auth, getVendorById);


module.exports = router;
