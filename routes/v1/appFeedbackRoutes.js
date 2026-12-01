const express = require("express");
const router = express.Router();
const authMiddleware = require("../../middleware/authMiddleware"); // Aapka auth middleware
const {
  checkAppFeedbackStatus,
  submitAppFeedback,
  skipAppFeedback,
  getAppFeedbacks,
  deleteAppFeedbackById,
  deleteAppFeedbacks,
} = require("../../controllers/v1/appFeedbackController");

router.get("/check-status", authMiddleware, checkAppFeedbackStatus);
router.post("/submit", authMiddleware, submitAppFeedback);
router.post("/skip", authMiddleware, skipAppFeedback);
router.get("/", authMiddleware, getAppFeedbacks); // Get all feedbacks (admin only)
router.delete("/delete/:feedbackId", authMiddleware, deleteAppFeedbackById); // Delete feedback by ID (admin only)
router.delete("/delete/", authMiddleware, deleteAppFeedbacks); // Delete all feedbacks (admin only)

module.exports = router;