const express = require("express");
const router = express.Router();
const auth = require("../../middleware/authMiddleware");
const role = require("../../middleware/rolemiddleware");
const {
  globalSearch,
  // getNotifications,
  // markAllNotificationsRead,
  getProfile,
  updateProfile,
  getAdmin,
  // markNotificationsRead,
  // createAndSendNotification,
} = require("../../controllers/v1/adminController");
const { getNotifications, markNotificationsRead, markAllNotificationsRead } = require("../../utils/sendNotification");
router.get("/search", auth, role("admin"), globalSearch);
// router.post("/send-notifications", createAndSendNotification);
router.get("/notifications", auth, getNotifications);
router.patch("/update/notifications/read/:id", auth, markNotificationsRead);
router.patch("/update/notifications/read-all", auth, markAllNotificationsRead);
router.get("/", getAdmin);
router.get("/profile/:id", auth, role("admin"), getProfile);
router.put("/update/profile/:id", auth, role("admin"), updateProfile);

module.exports = router;

