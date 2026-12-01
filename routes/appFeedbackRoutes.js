const express = require("express");
const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware"); // Aapka auth middleware
const {
  checkAppFeedbackStatus,
  submitAppFeedback,
  skipAppFeedback,
  getAppFeedbacks,
} = require("../controllers/appFeedbackController");

router.get("/check-status", authMiddleware, checkAppFeedbackStatus);
router.post("/submit", authMiddleware, submitAppFeedback);
router.post("/skip", authMiddleware, skipAppFeedback);
router.get("/", authMiddleware, getAppFeedbacks); // Optional: Get all feedbacks (admin only)

module.exports = router;