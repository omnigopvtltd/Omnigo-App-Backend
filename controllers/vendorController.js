require("dotenv").config();
const mongoose = require("mongoose");
const Vendor = require("../models/Vendor");
const VendorBranch = require("../models/VendorBranch");
const OTP = require("../models/Otp");

const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const axios = require("axios");
const nodemailer = require("nodemailer");

const { OAuth2Client } = require("google-auth-library");
const { body, validationResult } = require("express-validator");
const Order = require("../models/Order");
const Deal = require("../models/Deal");
const {
  getProductId,
  activeSpecificDealsQuery,
  getSpecificDealPrice,
} = require("../utils/specificDeals");
const Product = require("../models/Product");
const { createFlexibleRegex } = require("../utils/categoryMatch");
const {
  sendNotification,
  sendNotificationToVendor,
} = require("../utils/sendNotification");
const Campaign = require("../models/Campaign");
const Zone = require("../models/Zone");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const app = require("../config/firebase");

// ======================================================
// FIREBASE TOKEN
// ======================================================
exports.createFirebaseToken = (userId, role = "vendor") => {
  return getAuth(app).createCustomToken(userId, { role });
};

// ======================================================
// CONFIGURATIONS & HELPERS
// ======================================================
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

exports.generateToken = (vendor) => {
  return jwt.sign({ id: vendor._id, role: "vendor" }, process.env.JWT_SECRET, {
    expiresIn: "30d",
  });
};

const sendVendorResponse = (
  res,
  message,
  payload,
  statusCode = 200,
  firebaseToken,
) => {
  // Extract vendor object whether passed directly or nested inside payload
  const vendorObj = payload.vendor || payload;
  const branchObj = payload.branch || null;
  // const tempPassword = payload.tempPassword || null;

  // Generate token from the actual vendor object
  const token = exports.generateToken(vendorObj);

  const responseBody = {
    success: true,
    message,
    token,
    firebaseToken,
    vendor: {
      id: vendorObj._id || vendorObj.id,
      businessName: vendorObj.businessName || "",
      businessEmail: vendorObj.businessEmail || "",
      businessPhone: vendorObj.businessPhone || "",
      role: "vendor",
      isPhoneVerified: vendorObj.isPhoneVerified || false,
      isEmailVerified: vendorObj.isEmailVerified || false,
      verificationStatus: vendorObj.verificationStatus || "pending",
      isBlocked: vendorObj.isBlocked || false,
      isProfileCompleted: vendorObj.isProfileCompleted || false,
      lastLogin: vendorObj.lastLogin || null,

      // Owner Details
      ownerName: vendorObj.ownerName || "",
      ownerPhone: vendorObj.ownerPhone || "",
      ownerEmail: vendorObj.ownerEmail || "",
      profilePicture: vendorObj.profilePicture || "",

      // Flat CNIC & Personal Details
      cnicNumber: vendorObj.cnicNumber || "",
      cnicFrontPicture: vendorObj.cnicFrontPicture || "",
      cnicBackPicture: vendorObj.cnicBackPicture || "",

      // Document Files / URLs
      incorporationCertificate: vendorObj.incorporationCertificate || "",
      foodSafetyLicense: vendorObj.foodSafetyLicense || "",
      ntnCertificate: vendorObj.ntnCertificate || "",

      // Profile & Store Details
      businessType: vendorObj.businessType || "restaurant",
      category: vendorObj.category || "",
      logo: vendorObj.logo || "",
      coverImage: vendorObj.coverImage || "",
      description: vendorObj.description || "",
      businessRegistrationNumber: vendorObj.businessRegistrationNumber || "",
      taxNumber: vendorObj.taxNumber || "",
      foodLicenseNumber: vendorObj.foodLicenseNumber || "",

      branches: vendorObj.branches || [],

      // Payout Object
      payout: vendorObj.payout || {},
    },
  };

  // Attach optional details if present
  if (branchObj) {
    responseBody.branch = branchObj;
  }

  // if (tempPassword) {
  //   responseBody.tempPassword = tempPassword;
  // }

  return res.status(statusCode).json(responseBody);
};

const generateOtp = () => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

// ======================================================
// SAVE FCM TOKEN
// ======================================================
exports.saveFcmToken = async (req, res) => {
  try {
    const { fcmToken } = req.body;
    await Vendor.findByIdAndUpdate(req.user.id, { fcmToken });

    return res.status(200).json({
      success: true,
      message: "FCM token saved successfully",
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ======================================================
// OTP CONTROLLERS
// ======================================================
exports.sendOTP = async (req, res) => {
  try {
    const { vendorId, type, value, purpose } = req.body;

    if (!vendorId || !type || !value || !purpose) {
      return res.status(400).json({
        success: false,
        message: "vendorId, type, value, and purpose are required",
      });
    }

    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor not found",
      });
    }

    const otp = generateOtp(); // e.g. "123456"
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes expiration

    const queryFilter = { vendorId, purpose, type };
    const updateData = {
      vendorId,
      otp,
      type,
      purpose,
      verified: false,
      isUsed: false,
      attempts: 0,
      expiresAt,
      phone: type === "phone" ? value : null,
      email: type === "email" ? value : null,
    };

    // Upsert record cleanly into Database
    const savedOtp = await OTP.findOneAndUpdate(queryFilter, updateData, {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
    });

    console.log("OTP Saved in DB Successfully:", savedOtp);

    // Send Email if channel is email
    if (type === "email") {
      await transporter.sendMail({
        from: process.env.EMAIL_USER,
        to: value,
        subject: "Vendor Verification OTP",
        html: `<h2>Your Vendor Verification OTP</h2><h1>${otp}</h1><p>Expires in 5 minutes</p>`,
      });
    }

    return res.status(200).json({
      success: true,
      message: "OTP sent successfully",
      // Production par 'otp' strip kar sakti hain:
      otp: process.env.NODE_ENV === "development" ? otp : undefined,
    });
  } catch (err) {
    console.error("SEND OTP ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.verifyOTP = async (req, res) => {
  try {
    const { vendorId, otp, purpose } = req.body;

    if (!vendorId || !otp || !purpose) {
      return res.status(400).json({
        success: false,
        message: "vendorId, otp, and purpose are required",
      });
    }

    // Find active non-used OTP
    const record = await OTP.findOne({
      vendorId,
      purpose,
      isUsed: false,
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: "OTP not found or already used. Please request a new OTP.",
      });
    }

    // Check expiration
    if (new Date(record.expiresAt).getTime() < Date.now()) {
      return res
        .status(400)
        .json({ success: false, message: "OTP has expired" });
    }

    // Check OTP Match
    if (String(record.otp).trim() !== String(otp).trim()) {
      // Increment attempt counter
      record.attempts = (record.attempts || 0) + 1;
      await record.save();
      return res
        .status(400)
        .json({ success: false, message: "Invalid OTP code" });
    }

    // Mark OTP as verified & used
    record.verified = true;
    record.isUsed = true;
    await record.save();

    // Fetch Vendor
    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res
        .status(404)
        .json({ success: false, message: "Vendor not found" });
    }

    // Update Vendor Verification status according to schema keys
    if (purpose === "phone-verification") {
      if (record.phone) vendor.businessPhone = record.phone;
      vendor.isPhoneVerified = true;
      await vendor.save();
    } else if (purpose === "email-verification") {
      if (record.email) vendor.businessEmail = record.email;
      vendor.isEmailVerified = true;
      await vendor.save();
    }

    const vendorResponse = vendor.toObject();
    delete vendorResponse.password;

    return res.status(200).json({
      success: true,
      message: "OTP verified successfully",
      vendor: vendorResponse,
    });
  } catch (err) {
    console.error("VERIFY OTP ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Random Password Generator (e.g. "Omnigo@8a3f9")
const generateRandomPassword = (length = 8) => {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@#$";
  let password = "Omnigo@"; // Prefix for brand consistency
  for (let i = 0; i < length; i++) {
    password += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return password;
};

// ======================================================
// SIGNUP & LOGIN
// ======================================================
exports.validateSignup = [
  body("businessPhone").notEmpty().withMessage("Phone number is required"),
  // body("businessEmail").isEmail().withMessage("Valid email is required"),
  // body("password")
  //   .isLength({ min: 6 })
  //   .withMessage("Password must be at least 6 characters"),
];

const BACKEND_URL = "https://api.omnigoapp.com";

// Helper Function: Local file upload ya URL string dono ko absolute backend URL me convert karne ke liye
const processLocalMediaFields = (
  reqFiles = {},
  reqBody = {},
  fieldNames = [],
) => {
  const result = {};

  fieldNames.forEach((fieldName) => {
    const file = reqFiles[fieldName]?.[0];
    const fallbackPath = reqBody[fieldName];

    if (file) {
      // Direct Multer diskStorage path/filename extraction
      // Server relative path generate karne ke liye:
      console.log(file);
      result[fieldName] =
        `${BACKEND_URL}/uploads/${file.originalname || file.path?.replace(/\\/g, "/")}`;
    } else if (fallbackPath && typeof fallbackPath === "string") {
      result[fieldName] = fallbackPath.trim();
    } else {
      result[fieldName] = "";
    }
  });

  return result;
};
// exports.signup = async (req, res) => {
//   try {
//     const errors = validationResult(req);
//     if (!errors.isEmpty()) {
//       return res.status(400).json({ success: false, errors: errors.array() });
//     }

//     const {
//       // Vendor Documents & Verification
//       cnicNumber,
//       cnicFrontPicture,
//       cnicBackPicture,
//       incorporationCertificate,
//       foodSafetyLicense,
//       ntnCertificate,
//       // Vendor Profile Details
//       businessName,
//       businessType,
//       businessPhone,
//       businessEmail,
//       category,
//       logo,
//       coverImage,
//       description,
//       businessRegistrationNumber,
//       taxNumber,
//       foodLicenseNumber,

//       // Owner information
//       ownerName,
//       ownerEmail,
//       ownerPhone,
//       profilePicture,

//       // Payout Configuration
//       payoutBankName,
//       payoutAccountTitle,
//       payoutAccountNumber,
//       payoutPaymentMethod,
//       payoutIban,
//       payoutWalletNumber,
//       // Initial Branch Details
//       branchData,
//     } = req.body;

//     // File Object Extractors (Multer `req.files` support agar files upload ho rahi hain)
//     const files = req.files || {};

//     const normalizedPhone = String(businessPhone).trim();

//     // 1. Check existing vendor
//     const existingVendor = await Vendor.findOne({
//       businessPhone: normalizedPhone,
//     });
//     if (existingVendor) {
//       return res.status(400).json({
//         success: false,
//         message: "Phone number already registered to a vendor",
//       });
//     }

//     // 2. AUTO-GENERATE RANDOM PASSWORD
//     const rawAutoPassword = generateRandomPassword(6); // Generates e.g., "Omnigo@k79f2"
//     const hash = await bcrypt.hash(rawAutoPassword, 12);

//     // 3. Build vendorData Object cleanly matching your Schema EXACTLY
//     const vendorData = {
//       businessName: businessName || `Vendor_${normalizedPhone.slice(-4)}`,
//       businessPhone: normalizedPhone,
//       businessEmail: businessEmail
//         ? String(businessEmail).toLowerCase().trim()
//         : "",
//       password: hash,

//       // Account Status Flags
//       isPhoneVerified: false,
//       isEmailVerified: false,
//       verificationStatus: "pending", // Schema Enum match: ["draft", "pending", "approved", "rejected", "suspended"]
//       isBlocked: false,

//       // Owner Details
//       ownerName: ownerName || "",
//       ownerPhone: ownerPhone || "",
//       ownerEmail: ownerEmail
//         ? String(ownerEmail).toLowerCase().trim()
//         : String(businessEmail).toLowerCase().trim(),
//       profilePicture: processMediaField(
//         profilePicture,
//         files.profilePicture?.[0],
//       ),

//       // Flat CNIC & Personal Details (As defined in Schema)
//       cnicNumber: cnicNumber || "",
//       cnicFrontPicture: processMediaField(
//         cnicFrontPicture,
//         files.cnicFrontPicture?.[0],
//       ),
//       cnicBackPicture: processMediaField(
//         cnicBackPicture,
//         files.cnicBackPicture?.[0],
//       ),

//       // Document Files / URLs
//       incorporationCertificate: processMediaField(
//         incorporationCertificate,
//         files.incorporationCertificate?.[0],
//       ),
//       foodSafetyLicense: processMediaField(
//         foodSafetyLicense,
//         files.foodSafetyLicense?.[0],
//       ),
//       ntnCertificate: processMediaField(
//         ntnCertificate,
//         files.ntnCertificate?.[0],
//       ),

//       // Profile & Store Details
//       businessType: businessType || "restaurant",
//       category: category || "",
//       logo: processMediaField(logo, files.logo?.[0]),
//       coverImage: processMediaField(coverImage, files.coverImage?.[0]),
//       description: description || "",
//       businessRegistrationNumber: businessRegistrationNumber || "",
//       taxNumber: taxNumber || "",
//       foodLicenseNumber: foodLicenseNumber || "",

//       // Payout Object (Schema name matches 'payout')
//       payout: {
//         accountHolderName: payoutAccountTitle || "",
//         paymentMethod: payoutPaymentMethod || "bank",
//         bankName: payoutBankName || "",
//         accountNumber: payoutAccountNumber || "",
//         iban: payoutIban || "",
//         walletNumber: payoutWalletNumber || "",
//         isVerified: false,
//       },
//     };

//     // 4. Save Vendor to MongoDB
//     const vendor = await Vendor.create(vendorData);

//     // 5. Create Initial Operational Branch (If Provided)
//     let defaultBranch = null;
//     if (branchData) {
//       const parsedBranch =
//         typeof branchData === "string" ? JSON.parse(branchData) : branchData;
//       const {
//         branchName,
//         phone: branchPhone,
//         address,
//         area,
//         city,
//         longitude,
//         latitude,
//       } = parsedBranch;

//       defaultBranch = await VendorBranch.create({
//         vendorId: vendor._id,
//         branchName: branchName || `${vendor.businessName} Main Branch`,
//         phone: branchPhone || vendor.businessPhone,
//         address: address || "",
//         area: area || "",
//         city: city || "",
//         location: {
//           type: "Point",
//           coordinates: [Number(longitude) || 0, Number(latitude) || 0],
//         },
//         isActive: true,
//         isRushMode:true,
//         isOpen: true,
//       });
//     }

//     // =========================================================================
//     // 📡 6. REAL-TIME SOCKET EMIT & PUSH NOTIFICATIONS
//     // =========================================================================
//     const io = req.app.get("io");

//     const payloadData = {
//       vendorId: vendor._id,
//       businessName: vendor.businessName,
//       logo: vendor.logo,
//       category: vendor.category,
//       branch: defaultBranch,
//     };

//     if (io) {
//       // 1. Emit to ALL Connected Users (Real-time update on user main screen)
//       io.to("role:user").emit("newVendorAdded", {
//         message: "A new vendor has joined Omnigo!",
//         vendor: payloadData,
//       });

//       // 2. Emit to Admin Panel (For verification review)
//       io.to("role:admin").emit("newVendorRegisteredAdmin", {
//         message: "New vendor registered and pending approval",
//         vendorId: vendor._id,
//       });
//     }

//     // 3. Send Push Notifications via FCM (If FCM Service is configured)
//     try {
//       // Send FCM to Users
//       await sendNotificationToVendor({
//         topic: "users",
//         title: `New ${vendor.businessType} On Omnigo!`,
//         body: `${vendor.businessName} is now available near you. Order now!`,
//         data: { type: "NEW_VENDOR", vendorId: String(vendor._id) },
//       });

//       // Send FCM to Riders
//       await sendNotificationToVendor({
//         topic: "riders",
//         title: "New Partner Onboarded 🚀",
//         body: `${vendor.businessName} joined Omnigo. Get ready for new pickup orders!`,
//         data: { type: "NEW_VENDOR_RIDER", vendorId: String(vendor._id) },
//       });
//     } catch (notifErr) {
//       console.error("FCM Notification Error (Non-blocking):", notifErr.message);
//     }
// // Response Preparation
// const vendorResponse = vendor.toObject();
// delete vendorResponse.password;

// return sendVendorResponse(
//   res,
//   "Vendor signup successful",
//   {
//     vendor: vendorResponse,
//     branch: defaultBranch,
//     tempPassword: rawAutoPassword,
//   },
//   201
//     );
//   } catch (err) {
//     console.error("VENDOR SIGNUP ERROR:", err);
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

exports.signup = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const {
      // Vendor Documents & Verification
      cnicNumber,
      cnicFrontPicture,
      cnicBackPicture,
      incorporationCertificate,
      foodSafetyLicense,
      ntnCertificate,

      // Vendor Profile Details
      businessName,
      businessType,
      businessPhone,
      businessEmail,
      category,
      logo,
      coverImage,
      description,
      businessRegistrationNumber,
      taxNumber,
      foodLicenseNumber,

      // Owner information
      ownerName,
      ownerEmail,
      ownerPhone,
      profilePicture,

      // Payout Configuration
      payoutBankName,
      payoutAccountTitle,
      payoutAccountNumber,
      payoutPaymentMethod,
      payoutIban,
      payoutWalletNumber,

      // Branch Details (Supports single Object or Array of Objects)
      branchData,
    } = req.body;

    const files = req.files || {};
    const media = processLocalMediaFields(req.files, req.body, [
      "profilePicture",
      "cnicFrontPicture",
      "cnicBackPicture",
      "incorporationCertificate",
      "foodSafetyLicense",
      "ntnCertificate",
      "logo",
      "coverImage",
    ]);
    const normalizedPhone = String(businessPhone).trim();

    // 1. Check existing vendor
    const existingVendor = await Vendor.findOne({
      businessPhone: normalizedPhone,
    });
    if (existingVendor) {
      return res.status(400).json({
        success: false,
        message: "Phone number already registered to a vendor",
      });
    }

    // 2. AUTO-GENERATE RANDOM PASSWORD
    const rawAutoPassword = generateRandomPassword(6);
    const hash = await bcrypt.hash(rawAutoPassword, 12);

    // 3. Build vendorData Object
    const vendorData = {
      businessName: businessName || `Vendor_${normalizedPhone.slice(-4)}`,
      businessPhone: normalizedPhone,
      businessEmail: businessEmail
        ? String(businessEmail).toLowerCase().trim()
        : "",
      password: hash,

      isPhoneVerified: false,
      isEmailVerified: false,
      verificationStatus: "pending",
      isBlocked: false,

      ownerName: ownerName || "",
      ownerPhone: ownerPhone || "",
      ownerEmail: ownerEmail
        ? String(ownerEmail).toLowerCase().trim()
        : String(businessEmail).toLowerCase().trim(),
      profilePicture: media.profilePicture || "",

      cnicNumber: cnicNumber || "",
      cnicFrontPicture: media.cnicFrontPicture || "",
      cnicBackPicture: media.cnicBackPicture || "",

      incorporationCertificate: media.incorporationCertificate || "",
      foodSafetyLicense: media.foodSafetyLicense || "",
      ntnCertificate: media.ntnCertificate || "",

      businessType: businessType || "restaurant",
      category: category || "",
      logo: media.logo || "",
      coverImage: media.coverImage || "",
      businessRegistrationNumber: businessRegistrationNumber || "",
      taxNumber: taxNumber || "",
      foodLicenseNumber: foodLicenseNumber || "",

      payout: {
        accountHolderName: payoutAccountTitle || "",
        paymentMethod: payoutPaymentMethod || "bank",
        bankName: payoutBankName || "",
        accountNumber: payoutAccountNumber || "",
        iban: payoutIban || "",
        walletNumber: payoutWalletNumber || "",
        isVerified: false,
      },
    };

    // 4. Save Vendor to MongoDB
    const vendor = await Vendor.create(vendorData);

    // 5. CREATE OPERATIONAL BRANCHES (Handles Single & Multiple Branches)
    let createdBranches = [];

    if (branchData) {
      let parsedBranches = [];

      // Parse JSON string if sent via FormData
      if (typeof branchData === "string") {
        try {
          parsedBranches = JSON.parse(branchData);
        } catch (e) {
          parsedBranches = [];
        }
      } else {
        parsedBranches = branchData;
      }

      // Convert Single Branch Object to Array
      if (!Array.isArray(parsedBranches)) {
        parsedBranches = [parsedBranches];
      }

      // Format branches payload for insertMany
      const branchesToInsert = parsedBranches.map((b, index) => ({
        vendorId: vendor._id,
        branchName:
          b.branchName ||
          `${vendor.businessName} ${index === 0 ? "Main Branch" : `Branch ${index + 1}`}`,
        phone: b.phone || vendor.businessPhone,
        address: b.address || "",
        area: b.area || "",
        city: b.city || "",
        location: {
          type: "Point",
          coordinates: [Number(b.latitude) || 0, Number(b.longitude) || 0],
        },
        isActive: true,
        isRushMode: false,
        isOpen: true,
      }));

      // Batch Insert in DB
      if (branchesToInsert.length > 0) {
        createdBranches = await VendorBranch.insertMany(branchesToInsert);
      }
    }

    // 6. REAL-TIME SOCKET EMIT & PUSH NOTIFICATIONS
    const io = req.app.get("io");

    const payloadData = {
      vendorId: vendor._id,
      businessName: vendor.businessName,
      logo: vendor.logo,
      category: vendor.category,
      branches: createdBranches,
    };

    if (io) {
      io.to("role:user").emit("newVendorAdded", {
        message: "A new vendor has joined Omnigo!",
        vendor: payloadData,
      });

      io.to("role:admin").emit("newVendorRegisteredAdmin", {
        message: "New vendor registered and pending approval",
        vendorId: vendor._id,
      });
    }

    try {
      await sendNotificationToVendor({
        vendorId: `${vendor._id}`,
        title: `You are successfully Login`,
        message: `${vendor.businessName} is now available near you. Order now!`,
        data: { type: "NEW_VENDOR", vendorId: String(vendor._id) },
      });

      // await sendNotificationToVendor({
      //   topic: "riders",
      //   title: "New Partner Onboarded 🚀",
      //   body: `${vendor.businessName} joined Omnigo. Get ready for new pickup orders!`,
      //   data: { type: "NEW_VENDOR_RIDER", vendorId: String(vendor._id) },
      // });
    } catch (notifErr) {
      console.error("FCM Notification Error (Non-blocking):", notifErr.message);
    }

    const vendorResponse = vendor.toObject();
    delete vendorResponse.password;

    let firebaseToken = null;
    try {
      firebaseToken = await exports.createFirebaseToken(
        vendor._id.toString(),
        "vendor",
      );

        await Vendor.findOneAndUpdate(
    { _id: vendor._id }, // Yahan user._id use karein
    { firebaseToken },
    { new: true } // Updated document wapas lene ke liye
  );
    } catch (e) {
      console.error("Firebase custom token error:", e);
      // login fail nahi karna, sirf chat ke liye token missing hoga
    }

    return sendVendorResponse(
      res,
      "Vendor signup successful",
      {
        vendor: vendorResponse,
        branches: createdBranches, // Array of created branches
        tempPassword: rawAutoPassword,
      },
      201,
      firebaseToken,
    );
  } catch (err) {
    console.error("VENDOR SIGNUP ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.register = async (req, res) => {
  try {
    const vendorId = req.user.id || req.user._id;
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const {
      // Vendor Documents & Verification
      cnicNumber,
      cnicFrontPicture,
      cnicBackPicture,
      incorporationCertificate,
      foodSafetyLicense,
      ntnCertificate,

      // Vendor Profile Details
      businessName,
      businessType,
      businessPhone,
      businessEmail,
      category,
      logo,
      coverImage,
      description,
      businessRegistrationNumber,
      taxNumber,
      foodLicenseNumber,

      // Owner information
      ownerName,
      ownerEmail,
      ownerPhone,
      profilePicture,

      // Payout Configuration
      payoutBankName,
      payoutAccountTitle,
      payoutAccountNumber,
      payoutPaymentMethod,
      payoutIban,
      payoutWalletNumber,

      // Branch Details (Supports single Object or Array of Objects)
      branchData,
    } = req.body;

    const media = processLocalMediaFields(req.files, req.body, [
      "profilePicture",
      "cnicFrontPicture",
      "cnicBackPicture",
      "incorporationCertificate",
      "foodSafetyLicense",
      "ntnCertificate",
      "logo",
      "coverImage",
    ]);
    const normalizedPhone = String(businessPhone).trim();

    if (cnicNumber == "") {
      return res.status(400).json({
        success: false,
        message: "Cnic Number is required",
      });
    }
    // 1. Check existing vendor
    const existingVendor = await Vendor.findById(vendorId);
    if (!existingVendor) {
      return res.status(400).json({
        success: false,
        message: "Vendor Not Found",
      });
    }

    // // 2. AUTO-GENERATE RANDOM PASSWORD
    // const rawAutoPassword = generateRandomPassword(6);
    // const hash = await bcrypt.hash(rawAutoPassword, 12);

    // 3. Build vendorData Object
    const vendorData = {
      businessName: businessName || `Vendor_${normalizedPhone.slice(-4)}`,
      businessPhone: normalizedPhone,
      businessEmail: businessEmail
        ? String(businessEmail).toLowerCase().trim()
        : "",
      businessType: businessType
        ? String(businessType).toLowerCase().trim()
        : "",
      // password: hash,

      isPhoneVerified: false,
      isEmailVerified: false,
      verificationStatus: "pending",
      isBlocked: false,

      ownerName: ownerName || "",
      ownerPhone: ownerPhone || "",
      ownerEmail: ownerEmail
        ? String(ownerEmail).toLowerCase().trim()
        : String(businessEmail).toLowerCase().trim(),
      profilePicture: media.profilePicture || "",

      cnicNumber: cnicNumber || "",
      cnicFrontPicture: media.cnicFrontPicture || "",
      cnicBackPicture: media.cnicBackPicture || "",
      incorporationCertificate: media.incorporationCertificate || "",
      foodSafetyLicense: media.foodSafetyLicense || "",
      ntnCertificate: media.ntnCertificate || "",
      logo: media.logo || "",
      coverImage: media.coverImage || "",
      description: description || "",
      businessRegistrationNumber: businessRegistrationNumber || "",
      taxNumber: taxNumber || "",
      foodLicenseNumber: foodLicenseNumber || "",

      payout: {
        accountHolderName: payoutAccountTitle || "",
        paymentMethod: payoutPaymentMethod || "bank",
        bankName: payoutBankName || "",
        accountNumber: payoutAccountNumber || "",
        iban: payoutIban || "",
        walletNumber: payoutWalletNumber || "",
        isVerified: false,
      },
    };

    // 4. Save Vendor to MongoDB
    const vendor = await Vendor.findByIdAndUpdate(req.user?.id, vendorData, {
      new: true,
    });

    // 5. CREATE OPERATIONAL BRANCHES (Handles Single & Multiple Branches)
    let createdBranches = [];

    if (branchData) {
      let parsedBranches = [];

      // Parse JSON string if sent via FormData
      if (typeof branchData === "string") {
        try {
          parsedBranches = JSON.parse(branchData);
        } catch (e) {
          parsedBranches = [];
        }
      } else {
        parsedBranches = branchData;
      }

      // Convert Single Branch Object to Array
      if (!Array.isArray(parsedBranches)) {
        parsedBranches = [parsedBranches];
      }

      // Format branches payload for insertMany
      const branchesToInsert = parsedBranches.map((b, index) => ({
        vendorId: vendor._id,
        branchName:
          b.branchName ||
          `${vendor.businessName} ${index === 0 ? "Main Branch" : `Branch ${index + 1}`}`,
        phone: b.phone || vendor.businessPhone,
        address: b.address || "",
        area: b.area || "",
        city: b.city || "",
        location: {
          type: "Point",
          coordinates: [Number(b.latitude) || 0, Number(b.longitude) || 0],
        },
        isActive: true,
        isRushMode: false,
        isOpen: true,
      }));

      // Batch Insert in DB
      if (branchesToInsert.length > 0) {
        createdBranches = await VendorBranch.insertMany(branchesToInsert);
      }
    }

    // 6. REAL-TIME SOCKET EMIT & PUSH NOTIFICATIONS
    const io = req.app.get("io");

    const payloadData = {
      vendorId: vendor._id,
      businessName: vendor.businessName,
      logo: vendor.logo,
      category: vendor.category,
      branches: createdBranches,
    };

    if (io) {
      io.to("role:user").emit("newVendorAdded", {
        message: "A new vendor has joined Omnigo!",
        vendor: payloadData,
      });

      io.to("role:admin").emit("newVendorRegisteredAdmin", {
        message: "New vendor registered and pending approval",
        vendorId: vendor._id,
      });
    }

    try {
      await sendNotification({
        role: "user",
        title: `New ${vendor.businessType} joined Omnigo`,
        message: `${vendor.businessName} is now available near you. Order now!`,
        data: { type: "NEW_VENDOR", vendorId: String(vendor._id) },
      });

      await sendNotification({
        topic: "riders",
        title: "New Partner Onboarded 🚀",
        message: `${vendor.businessName} joined Omnigo. Get ready for new pickup orders!`,
        data: { type: "NEW_VENDOR_RIDER", vendorId: String(vendor._id) },
      });

      if (
        !vendorData.incorporationCertificate ||
        vendorData.incorporationCertificate === ""
      ) {
        await sendNotificationToVendor({
          vendorId,
          role: "vendor",
          type: "system",
          title: "Notice: Registeration not completed!",
          message: `Official incorporation certificates are currently optional to streamline your onboarding. However, you must submit your valid documents within 7 days to ensure uninterrupted store operations and account verification.`,
        });
      }
    } catch (notifErr) {
      console.error("FCM Notification Error (Non-blocking):", notifErr.message);
    }

    const vendorResponse = vendor.toObject();
    // delete vendorResponse.password;

    return sendVendorResponse(
      res,
      "Vendor register successful",
      {
        vendor: vendorResponse,
        branches: createdBranches, // Array of created branches
        // tempPassword: rawAutoPassword,
      },
      201,
    );
  } catch (err) {
    console.error("VENDOR REGISTER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.login = async (req, res) => {
  try {
    const { businessPhone, businessEmail, password } = req.body;
    let vendor = null;

    if (businessEmail) {
      vendor = await Vendor.findOne({
        businessEmail: businessEmail.toLowerCase().trim(),
      });
    } else if (businessPhone) {
      vendor = await Vendor.findOne({
        businessPhone: String(businessPhone).trim(),
      });
    } else {
      return res.status(400).json({
        success: false,
        message: "Please provide phone or email to log in",
      });
    }

    if (!vendor) {
      return res.status(400).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    if (vendor.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Your vendor account has been suspended.",
      });
    }

    // const match = await bcrypt.compare(password, vendor.password);
    // if (!match) {
    //   return res.status(400).json({
    //     success: false,
    //     message: "Invalid credentials",
    //   });
    // }

    vendor.lastLogin = new Date();
    await vendor.save();

    const vendorResponse = vendor.toObject();
    delete vendorResponse.password;

    let firebaseToken = null;
    try {
      firebaseToken = await exports.createFirebaseToken(
        vendor._id.toString(),
        "vendor",
      );

        await Vendor.findOneAndUpdate(
    { _id: vendor._id }, // Yahan user._id use karein
    { firebaseToken },
    { new: true } // Updated document wapas lene ke liye
  );
    } catch (e) {
      console.error("Firebase custom token error:", e);
      // login fail nahi karna, sirf chat ke liye token missing hoga
    }

    await sendNotificationToVendor(req.app, {
      vendorId: `${vendor._id}`, // Must be valid ObjectId string
      role: "Vendor",
      title: "Succesfully Logged In",
      message: "You have successfully logged in.",
      type: "system", // Explicitly handle string
      // data: { orderId: "12345" },
    });
    return sendVendorResponse(
      res,
      "Vendor login successful",
      vendorResponse,
      201,
      firebaseToken,
    );
  } catch (err) {
    console.error("VENDOR LOGIN ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ======================================================
// VENDOR GOOGLE SOCIAL LOGIN
// Dedicated for Vendor Model and Separate Collection
// ======================================================
// exports.vendorSocialLogin = async (req, res) => {
//   try {
//     const { idToken } = req.body;

//     if (!idToken) {
//       return res.status(400).json({
//         success: false,
//         message: "ID token is required",
//       });
//     }

//     // 1. Verify Google ID Token
//     const ticket = await googleClient.verifyIdToken({
//       idToken: idToken,
//       // audience: process.env.GOOGLE_CLIENT_ID,
//       audience: [
//     process.env.GOOGLE_CLIENT_ID,
//     process.env.GOOGLE_WEB_CLIENT_ID,
//     process.env.GOOGLE_ANDROID_CLIENT_ID,
//   ].filter(Boolean),
//     });

//     const payload = ticket.getPayload();
//     const { sub, email, name, picture } = payload;

//     if (!email) {
//       return res.status(400).json({
//         success: false,
//         message: "Email permission is required from Google account",
//       });
//     }

//     const normalizedEmail = email.toLowerCase().trim();

//     // 2. Search Vendor in Vendor Collection
//     let vendor = await Vendor.findOne({ businessEmail: normalizedEmail });

//     if (!vendor) {
//       // Create New Vendor Entry with Required Schema Fallbacks
//       const newVendorData = {
//         businessName: name || "New Vendor Business",
//         businessEmail: normalizedEmail,
//         ownerName: name || "",
//         ownerEmail: normalizedEmail,
//         googleId: sub,
//         profilePicture: picture || "",
//         isEmailVerified: true,

//         // Schema Defaults for Required/Non-nullable fields
//         password: "", // Social login vendors don't use raw password
//         businessPhone: "", // Optional or can be updated later in profile completion
//         cnicNumber: "PENDING_VERIFICATION", // Schema fallback for required cnicNumber
//       };

//       vendor = await Vendor.create(newVendorData);
//     } else {
//       // Existing Vendor - Link Google ID & update login date
//       if (!vendor.googleId) {
//         vendor.googleId = sub;
//       }
//       vendor.lastLogin = new Date();
//       await vendor.save();
//     }

//     // Check if vendor is blocked by Admin
//     if (vendor.isBlocked) {
//       return res.status(403).json({
//         success: false,
//         message: "Your vendor account has been blocked. Please contact support.",
//       });
//     }

//     // 3. Generate Auth JWT Token
//     const token = generateToken(vendor);

//     const vendorResponse = vendor.toObject();
//     delete vendorResponse.password;

//     return res.status(200).json({
//       success: true,
//       message: "Vendor Google login successful",
//       token,
//       data: vendorResponse,
//     });
//   } catch (err) {
//     console.error("VENDOR SOCIAL LOGIN ERROR:", err);
//     return res.status(401).json({
//       success: false,
//       message: "Invalid or expired Google token",
//       error: err.message,
//     });
//   }
// };
// ======================================================
// VENDOR SOCIAL LOGIN (GOOGLE & FACEBOOK SUPPORTED)
// ======================================================
exports.vendorSocialLogin = async (req, res) => {
  try {
    const { idToken, provider = "google" } = req.body;

    if (!idToken) {
      return res.status(400).json({
        success: false,
        message: "ID token is required",
      });
    }

    let sub, facebookId, email, name, picture;

    // 1. Social Provider Token Verification
    try {
      if (provider === "facebook") {
        // 1) Token valid ho aur hamari hi app ka ho
        const debug = await axios.get(
          "https://graph.facebook.com/debug_token",
          {
            params: {
              input_token: idToken,
              access_token: `${process.env.FACEBOOK_APP_ID}|${process.env.FACEBOOK_APP_SECRET}`,
            },
          },
        );
        const d = debug.data?.data;
        if (!d?.is_valid || d.app_id !== process.env.FACEBOOK_APP_ID) {
          return res.status(401).json({
            success: false,
            message: "Invalid Facebook token",
          });
        }

        // 2) Profile lein
        const { data } = await axios.get("https://graph.facebook.com/me", {
          params: {
            fields: "id,name,email,picture.type(large)",
            access_token: idToken,
          },
        });

        facebookId = data.id;
        name = data.name;
        email = data.email;
        picture = data.picture?.data?.url;
      } else {
        const ticket = await googleClient.verifyIdToken({
          idToken,
          audience: process.env.GOOGLE_CLIENT_ID,
        });
        ({ sub, email, name, picture } = ticket.getPayload());
      }
    } catch (authErr) {
      console.error(
        `${provider.toUpperCase()} Token Verification Failed:`,
        authErr.message,
      );
      return res.status(401).json({
        success: false,
        message: `Invalid or expired ${provider} token`,
        error: authErr.message,
      });
    }

    if (!email) {
      return res.status(400).json({
        success: false,
        message: `Email permission is required from ${provider} account`,
      });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // 2. Search Vendor in Vendor Collection
    // let vendor = await Vendor.findOne({ businessEmail: normalizedEmail });

    let vendor;

    if (provider === "google") {
      vendor = await Vendor.findOne({
        $or: [{ googleId: sub }, { businessEmail: normalizedEmail }],
      });
    } else if (provider === "facebook") {
      vendor = await Vendor.findOne({
        $or: [{ facebookId: facebookId }, { businessEmail: normalizedEmail }],
      });
    }

    if (!vendor) {
      // Create New Vendor Entry with Required Schema Fallbacks
      // const dummyPhone = `+92${Math.floor(1000000000 + Math.random() * 9000000000)}`;

      const newVendorData = {
        businessName: name || "New Vendor Business",
        businessEmail: normalizedEmail,
        // ownerName: name || "",
        // ownerEmail: normalizedEmail,
        facebookId: provider === "facebook" ? facebookId : null,
        googleId: provider === "google" ? sub : null,
        profilePicture: picture,
        isEmailVerified: true,

        // Dummy values to satisfy Mongoose 'required' & 'unique' schema
        // password: "SOCIAL_LOGIN_NOPASSWORD",
        // businessPhone: "",
        // cnicNumber: "",
      };

      vendor = await Vendor.create(newVendorData);
    } else {
      // Existing Vendor - Link ID & update login date
      if (provider === "google" && !vendor.googleId) {
        vendor.googleId = sub;
      } else if (provider === "facebook" && !vendor.facebookId) {
        vendor.facebookId = facebookId;
      }

      vendor.lastLogin = new Date();
      await vendor.save();
    }

    // Check if vendor is blocked
    if (vendor.isBlocked) {
      return res.status(403).json({
        success: false,
        message:
          "Your vendor account has been blocked. Please contact support.",
      });
    }

    // 3. Generate Auth JWT Token
    const token = exports.generateToken(vendor);
    const vendorResponse = vendor.toObject();
    delete vendorResponse.password;

    let firebaseToken = null;
    try {
      firebaseToken = await exports.createFirebaseToken(
        vendor._id.toString(),
        "vendor",
      );

      
      await Vendor.findOneAndUpdate(
        { _id: vendor._id }, // Yahan user._id use karein
        { firebaseToken },
        { new: true }, // Updated document wapas lene ke liye
      );
    } catch (e) {
      console.error("Firebase custom token error:", e);
      // login fail nahi karna, sirf chat ke liye token missing hoga
    }

    return res.status(200).json({
      success: true,
      message: `Vendor ${provider} social login successful`,
      token,
      firebaseToken,
      data: vendorResponse,
    });
  } catch (err) {
    console.error("VENDOR DB/INTERNAL ERROR:", err);
    return res.status(500).json({
      success: false,
      message: "Server error during social login",
      error: err.message,
    });
  }
};

// ======================================================
// OAUTH LOGINS
// ======================================================
exports.googleLogin = async (req, res) => {
  try {
    const { idToken } = req.body;
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const { name, email, sub } = ticket.getPayload();
    let vendor = await Vendor.findOne({ email });

    if (!vendor) {
      vendor = await Vendor.create({
        name,
        email,
        role: "vendor",
        googleId: sub,
        isEmailVerified: true,
      });
    }

    return sendVendorResponse(res, "Google login successful", vendor);
  } catch (err) {
    return res
      .status(401)
      .json({ success: false, message: "Invalid Google Token" });
  }
};

exports.facebookLogin = async (req, res) => {
  try {
    const { accessToken } = req.body;
    const response = await axios.get(
      `https://graph.facebook.com/me?fields=id,name,email&access_token=${accessToken}`,
    );

    const { id, name, email } = response.data;
    let vendor = await Vendor.findOne({ email });

    if (!vendor) {
      vendor = await Vendor.create({
        name,
        email,
        facebookId: id,
        isEmailVerified: true,
      });
    }

    return sendVendorResponse(res, "Facebook login successful", vendor);
  } catch (err) {
    return res
      .status(401)
      .json({ success: false, message: "Invalid Facebook Token" });
  }
};

exports.updateFcmToken = async (req, res) => {
  try {
    const { vendorId, fcmToken } = req.body;

    await Vendor.findByIdAndUpdate(vendorId, { fcmToken });

    return res.status(200).json({
      success: true,
      message: "FCM Token updated successfully",
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};

exports.firebaseToken = async (req, res) => {
  try {
    const firebaseToken = await exports.createFirebaseToken(
      req.user.id,
      "vendor",
    );

    await Vendor.findOneAndUpdate(
      { _id: req.user.id }, // Yahan user._id use karein
      { firebaseToken },
      { new: true }, // Updated document wapas lene ke liye
    );
    res.json({ success: true, firebaseToken });
  } catch (e) {
    console.log(e);
    res
      .status(500)
      .json({ success: false, message: "Failed to create firebase token" });
  }
};


exports.updateFcmToken = async (req, res) => {
  try {
    const { vendorId, fcmToken } = req.body;

    await Vendor.findByIdAndUpdate(vendorId, { fcmToken });

    return res.status(200).json({
      success: true,
      message: "FCM Token updated successfully",
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};
// ======================================================
// FORGOT & RESET PASSWORD
// ======================================================
exports.forgotPassword = async (req, res) => {
  try {
    const { businessEmail, businessPhone } = req.body;

    if (!businessEmail && !businessPhone) {
      return res.status(400).json({
        success: false,
        message: "Email or phone is required",
      });
    }

    const vendor = await Vendor.findOne({
      $or: [
        ...(businessEmail ? [{ businessEmail }] : []),
        ...(businessPhone ? [{ businessPhone }] : []),
      ],
    });

    if (!vendor) {
      return res
        .status(404)
        .json({ success: false, message: "Vendor not found" });
    }

    const otp = generateOtp();

    if (businessEmail) {
      await OTP.findOneAndUpdate(
        { userId: vendor._id, purpose: "forgot-password" },
        {
          userId: vendor._id,
          businessEmail: vendor.businessEmail,
          otp,
          type: "email",
          purpose: "forgot-password",
          verified: false,
          isUsed: false,
          expiresAt: Date.now() + 5 * 60 * 1000,
        },
        { upsert: true, new: true },
      );

      await transporter.sendMail({
        from: process.env.EMAIL_USER,
        to: businessEmail,
        subject: "Vendor Password Reset OTP",
        html: `<h2>Password Reset OTP</h2><h1>${otp}</h1><p>Expires in 5 minutes</p>`,
      });

      return res.status(200).json({
        success: true,
        vendorId: vendor._id,
        type: "email",
        message: "OTP sent to email",
      });
    }

    if (businessPhone) {
      await OTP.findOneAndUpdate(
        { userId: vendor._id, purpose: "forgot-password" },
        {
          userId: vendor._id,
          businessPhone: vendor.businessPhone,
          otp,
          type: "phone",
          purpose: "forgot-password",
          verified: false,
          isUsed: false,
          expiresAt: Date.now() + 5 * 60 * 1000,
        },
        { upsert: true, new: true },
      );

      return res.status(200).json({
        success: true,
        vendorId: vendor._id,
        type: "phone",
        message: "OTP sent to phone",
      });
    }
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const { vendorId, newPassword } = req.body;

    if (!vendorId || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "vendorId and newPassword required",
      });
    }

    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res
        .status(404)
        .json({ success: false, message: "Vendor not found" });
    }

    const record = await OTP.findOne({
      userId: vendorId,
      purpose: "forgot-password",
      verified: true,
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: "OTP verification required prior to password reset",
      });
    }

    vendor.password = await bcrypt.hash(newPassword, 12);
    vendor.lastPasswordChanged = new Date();
    await vendor.save();

    await OTP.deleteOne({ _id: record._id });

    return res.status(200).json({
      success: true,
      vendorId: vendor._id,
      message: "Password reset successful",
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ======================================================
// COMPLETE VENDOR PROFILE & INITIAL BRANCH CREATION
// ======================================================
exports.updateVendorProfile = async (req, res) => {
  try {
    const vendorId = req.user.id || req.user._id;

    const {
      storeName,
      businessDescription,
      logoImage,
      bannerImage,
      cnicNumber,
      cnicFrontPicture,
      cnicBackPicture,
      incorporationCertificate,
      foodSafetyLicense,
      ntnCertificate,
      businessName,
      businessType,
      businessPhone,
      businessEmail,
      category,
      logo,
      coverImage,
      description,
      businessRegistrationNumber,
      taxNumber,
      foodLicenseNumber,
      ownerName,
      ownerEmail,
      ownerPhone,
      profilePicture,
      payoutBankName,
      payoutAccountTitle,
      payoutAccountNumber,
      payoutPaymentMethod,
      payoutIban,
      payoutWalletNumber,
      branchData,
      storeHours,
      openingHours,
    } = req.body;

    // File Upload Processing (Multer compatibility)
    // const files = req.files || {};

    // const processMediaField = (bodyField, fileField, defaultValue) => {
    //   if (fileField && fileField.path) return fileField.path; // Multer Upload Path / Cloudinary URL
    //   if (bodyField) return bodyField;
    //   return defaultValue || "";
    // };

    const media = processLocalMediaFields(req.files, req.body, [
      "profilePicture",
      "cnicFrontPicture",
      "cnicBackPicture",
      "incorporationCertificate",
      "foodSafetyLicense",
      "ntnCertificate",
      "logo",
      "coverImage",
    ]);

    // 1. Fetch Vendor
    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor account not found",
      });
    }

    // 2. Business Details Update
    vendor.businessName = storeName || businessName || vendor.businessName;
    vendor.description =
      businessDescription || description || vendor.description;

    if (businessEmail)
      vendor.businessEmail = String(businessEmail).toLowerCase().trim();
    if (businessPhone) vendor.businessPhone = String(businessPhone).trim();

    if (businessType) vendor.businessType = businessType;
    if (category) vendor.category = category;

    if (businessRegistrationNumber)
      vendor.businessRegistrationNumber = businessRegistrationNumber;
    if (taxNumber) vendor.taxNumber = taxNumber;
    if (foodLicenseNumber) vendor.foodLicenseNumber = foodLicenseNumber;

    // 3. Helper: Format Opening Hours Array to Object Schema
    const formatOpeningHours = (inputHours) => {
      if (!inputHours) return null;
      let parsed = inputHours;
      if (typeof inputHours === "string") {
        try {
          parsed = JSON.parse(inputHours);
        } catch (e) {
          return null;
        }
      }

      if (!Array.isArray(parsed)) return null;

      const defaultDay = { isOpen: true, open: "10:00", close: "23:00" };
      const hoursObj = {
        monday: { ...defaultDay },
        tuesday: { ...defaultDay },
        wednesday: { ...defaultDay },
        thursday: { ...defaultDay },
        friday: { ...defaultDay },
        saturday: { ...defaultDay },
        sunday: { ...defaultDay },
      };

      parsed.forEach((item) => {
        const dayKey = item.day ? item.day.toLowerCase().trim() : "";
        if (hoursObj[dayKey]) {
          hoursObj[dayKey] = {
            isOpen: item.isOpen !== undefined ? Boolean(item.isOpen) : true,
            open: item.open || item.timeFrom || "10:00",
            close: item.close || item.timeTo || "23:00",
          };
        }
      });

      return hoursObj;
    };

    const globalOpeningHours = formatOpeningHours(storeHours);

    // 4. Owner Info
    if (ownerName) vendor.ownerName = ownerName;
    if (ownerPhone) vendor.ownerPhone = ownerPhone;
    if (ownerEmail) vendor.ownerEmail = String(ownerEmail).toLowerCase().trim();

    // 5. Media Files Processing (Logo, Cover, CNIC, Licenses)
    vendor.profilePicture = media.profilePicture || vendor.profilePicture || "";
    vendor.logo = media.logo || vendor.logo || "";
    vendor.coverImage = media.coverImage || vendor.coverImage || "";

    vendor.cnicNumber = cnicNumber || vendor.cnicNumber || "";
    vendor.cnicFrontPicture =
      media.cnicFrontPicture || vendor.cnicFrontPicture || "";
    vendor.cnicBackPicture =
      media.cnicBackPicture || vendor.cnicBackPicture || "";

    vendor.incorporationCertificate =
      media.incorporationCertificate || vendor.incorporationCertificate || "";
    vendor.foodSafetyLicense =
      media.foodSafetyLicense || vendor.foodSafetyLicense || "";
    vendor.ntnCertificate = media.ntnCertificate || vendor.ntnCertificate || "";

    // 6. Payout Info
    vendor.payout = {
      accountHolderName:
        payoutAccountTitle || vendor.payout?.accountHolderName || "",
      paymentMethod:
        payoutPaymentMethod || vendor.payout?.paymentMethod || "bank",
      bankName: payoutBankName || vendor.payout?.bankName || "",
      accountNumber: payoutAccountNumber || vendor.payout?.accountNumber || "",
      iban: payoutIban || vendor.payout?.iban || "",
      walletNumber: payoutWalletNumber || vendor.payout?.walletNumber || "",
      isVerified: vendor.payout?.isVerified || false,
    };

    vendor.verificationStatus = "pending";
    await vendor.save();

    // 7. BRANCHES PROCESSING (Duplicates & ID Conflict Fix)
    let parsedBranches = [];
    if (branchData) {
      const rawData =
        typeof branchData === "string" ? JSON.parse(branchData) : branchData;
      parsedBranches = Array.isArray(rawData) ? rawData : [rawData];
    }
    console.log("Parsed Branches:", parsedBranches);
    let updatedBranches = [];

    if (parsedBranches.length > 0) {
      updatedBranches = await Promise.all(
        parsedBranches.map(async (branch) => {
          const targetBranchName = branch.branchName;
          const targetBranchPhone = branch.phone || vendor.businessPhone;
          const branchOpeningHours =
            formatOpeningHours(branch.openingHours || branch.storeHours) ||
            globalOpeningHours;

          const updatePayload = {
            vendorId: vendor._id,
            branchName: targetBranchName,
            phone: targetBranchPhone,
            email: branch.email || vendor.businessEmail || "",
            address: branch.address || "",
            area: branch.area || "",
            city: branch.city || "Karachi",
            zipCode: branch.zipCode || "",
            country: branch.country || "Pakistan",
            isActive: branch.isActive !== undefined ? branch.isActive : true,
            isOpen: branch.isOpen !== undefined ? branch.isOpen : true,
          };

          if (branch.longitude !== undefined && branch.latitude !== undefined) {
            updatePayload.location = {
              type: "Point",
              coordinates: [
                Number(branch.latitude) || 0,
                Number(branch.longitude) || 0,
              ],
            };
          }

          if (branchOpeningHours) {
            updatePayload.openingHours = branchOpeningHours;
          }

          const hasValidId =
            branch._id && mongoose.Types.ObjectId.isValid(branch._id);

          if (hasValidId) {
            // EXPLICIT UPDATE: Duplicate key error bachane ke liye pehle ID check karke direct update
            const existingBranch = await VendorBranch.findOne({
              _id: branch._id,
              vendorId: vendor._id,
            });
            if (existingBranch) {
              return await VendorBranch.findByIdAndUpdate(
                branch._id,
                { $set: updatePayload },
                { new: true },
              );
            }
          }

          // INSERT/UPSERT FOR NEW BRANCHES ONLY
          return await VendorBranch.findOneAndUpdate(
            { vendorId: vendor._id, branchName: targetBranchName },
            { $set: updatePayload },
            { new: true, upsert: true, setDefaultsOnInsert: true },
          );
        }),
      );
    }

    vendor.noOfBranches = updatedBranches.length;
    await vendor.save();

    // 8. Real-time Broadcast via Socket IO
    const io = req.app.get("io");
    if (io) {
      io.to(`vendor:${vendor._id}`).emit("vendorProfileUpdated", {
        vendorId: vendor._id,
        vendor,
        branches: updatedBranches,
      });
    }

    const vendorResponse = vendor.toObject();
    delete vendorResponse.password;

    return res.status(200).json({
      success: true,
      message: "Vendor profile and branches updated successfully",
      vendor: vendorResponse,
      branches: updatedBranches,
    });
  } catch (err) {
    console.error("UPDATE VENDOR PROFILE ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =======================
// UPDATE VENDOR
// =======================
exports.updateVendor = async (req, res) => {
  try {
    const vendorId =
      req.user.id || req.user._id || req.params.id || req.params._id;

    const {
      storeName,
      businessDescription,
      logoImage,
      bannerImage,
      cnicNumber,
      cnicFrontPicture,
      cnicBackPicture,
      incorporationCertificate,
      foodSafetyLicense,
      ntnCertificate,
      businessName,
      businessType,
      businessPhone,
      businessEmail,
      category,
      logo,
      coverImage,
      description,
      businessRegistrationNumber,
      taxNumber,
      foodLicenseNumber,
      ownerName,
      ownerEmail,
      ownerPhone,
      profilePicture,
      payoutBankName,
      payoutAccountTitle,
      payoutAccountNumber,
      payoutPaymentMethod,
      payoutIban,
      payoutWalletNumber,
      branchData,
      storeHours,
    } = req.body;

    // File Upload Processing (Multer compatibility)
    // const files = req.files || {};

    // const processMediaField = (bodyField, fileField, defaultValue) => {
    //   if (fileField && fileField.path) return fileField.path; // Multer Upload Path / Cloudinary URL
    //   if (bodyField) return bodyField;
    //   return defaultValue || "";
    // };

    const media = processLocalMediaFields(req.files, req.body, [
      "profilePicture",
      "cnicFrontPicture",
      "cnicBackPicture",
      "incorporationCertificate",
      "foodSafetyLicense",
      "ntnCertificate",
      "logo",
      "coverImage",
    ]);

    // 1. Fetch Vendor
    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor account not found",
      });
    }

    // 2. Business Details Update
    vendor.businessName = storeName || businessName || vendor.businessName;
    vendor.description =
      businessDescription || description || vendor.description;

    if (businessEmail)
      vendor.businessEmail = String(businessEmail).toLowerCase().trim();
    if (businessPhone) vendor.businessPhone = String(businessPhone).trim();

    if (businessType) vendor.businessType = businessType;
    if (category) vendor.category = category;

    if (businessRegistrationNumber)
      vendor.businessRegistrationNumber = businessRegistrationNumber;
    if (taxNumber) vendor.taxNumber = taxNumber;
    if (foodLicenseNumber) vendor.foodLicenseNumber = foodLicenseNumber;

    // 3. Helper: Format Opening Hours Array to Object Schema
    const formatOpeningHours = (inputHours) => {
      if (!inputHours) return null;
      let parsed = inputHours;
      if (typeof inputHours === "string") {
        try {
          parsed = JSON.parse(inputHours);
        } catch (e) {
          return null;
        }
      }

      if (!Array.isArray(parsed)) return null;

      const defaultDay = { isOpen: true, open: "10:00", close: "23:00" };
      const hoursObj = {
        monday: { ...defaultDay },
        tuesday: { ...defaultDay },
        wednesday: { ...defaultDay },
        thursday: { ...defaultDay },
        friday: { ...defaultDay },
        saturday: { ...defaultDay },
        sunday: { ...defaultDay },
      };

      parsed.forEach((item) => {
        const dayKey = item.day ? item.day.toLowerCase().trim() : "";
        if (hoursObj[dayKey]) {
          hoursObj[dayKey] = {
            isOpen: item.isOpen !== undefined ? Boolean(item.isOpen) : true,
            open: item.open || item.timeFrom || "10:00",
            close: item.close || item.timeTo || "23:00",
          };
        }
      });

      return hoursObj;
    };

    const globalOpeningHours = formatOpeningHours(storeHours);

    // 4. Owner Info
    if (ownerName) vendor.ownerName = ownerName;
    if (ownerPhone) vendor.ownerPhone = ownerPhone;
    if (ownerEmail) vendor.ownerEmail = String(ownerEmail).toLowerCase().trim();

    // 5. Media Files Processing (Logo, Cover, CNIC, Licenses)
    // vendor.profilePicture = processMediaField(
    //   profilePicture,
    //   files.profilePicture?.[0],
    //   vendor.profilePicture,
    // );
    // vendor.logo = processMediaField(
    //   logoImage || logo,
    //   files.logoImage?.[0] || files.logo?.[0],
    //   vendor.logo,
    // );
    // vendor.coverImage = processMediaField(
    //   bannerImage || coverImage,
    //   files.bannerImage?.[0] || files.coverImage?.[0],
    //   vendor.coverImage,
    // );

    vendor.profilePicture = media.profilePicture || vendor.profilePicture;
    vendor.logo = media.logo || vendor.logo;
    vendor.coverImage = media.coverImage || vendor.coverImage;

    vendor.cnicNumber = cnicNumber || vendor.cnicNumber || "";
    // vendor.cnicFrontPicture = processMediaField(
    //   cnicFrontPicture,
    //   files.cnicFrontPicture?.[0],
    //   vendor.cnicFrontPicture,
    // );
    // vendor.cnicBackPicture = processMediaField(
    //   cnicBackPicture,
    //   files.cnicBackPicture?.[0],
    //   vendor.cnicBackPicture,
    // );

    // vendor.incorporationCertificate = processMediaField(
    //   incorporationCertificate,
    //   files.incorporationCertificate?.[0],
    //   vendor.incorporationCertificate,
    // );
    // vendor.foodSafetyLicense = processMediaField(
    //   foodSafetyLicense,
    //   files.foodSafetyLicense?.[0],
    //   vendor.foodSafetyLicense,
    // );
    // vendor.ntnCertificate = processMediaField(
    //   ntnCertificate,
    //   files.ntnCertificate?.[0],
    //   vendor.ntnCertificate,
    // );
    vendor.cnicFrontPicture = media.cnicFrontPicture || vendor.cnicFrontPicture;
    vendor.cnicBackPicture = media.cnicBackPicture || vendor.cnicBackPicture;
    vendor.incorporationCertificate =
      media.incorporationCertificate || vendor.incorporationCertificate;
    vendor.foodSafetyLicense =
      media.foodSafetyLicense || vendor.foodSafetyLicense;
    vendor.ntnCertificate = media.ntnCertificate || vendor.ntnCertificate;

    // 6. Payout Info
    vendor.payout = {
      accountHolderName:
        payoutAccountTitle || vendor.payout?.accountHolderName || "",
      paymentMethod:
        payoutPaymentMethod || vendor.payout?.paymentMethod || "bank",
      bankName: payoutBankName || vendor.payout?.bankName || "",
      accountNumber: payoutAccountNumber || vendor.payout?.accountNumber || "",
      iban: payoutIban || vendor.payout?.iban || "",
      walletNumber: payoutWalletNumber || vendor.payout?.walletNumber || "",
      isVerified: vendor.payout?.isVerified || false,
    };

    vendor.verificationStatus = "pending";
    await vendor.save();

    // 7. BRANCHES PROCESSING (Duplicates & ID Conflict Fix)
    let parsedBranches = [];
    if (branchData) {
      const rawData =
        typeof branchData === "string" ? JSON.parse(branchData) : branchData;
      parsedBranches = Array.isArray(rawData) ? rawData : [rawData];
    }
    console.log("Parsed Branches:", parsedBranches);
    let updatedBranches = [];

    if (parsedBranches.length > 0) {
      updatedBranches = await Promise.all(
        parsedBranches.map(async (branch) => {
          const targetBranchName = branch.branchName;
          const targetBranchPhone = branch.phone || vendor.businessPhone;
          const branchOpeningHours =
            formatOpeningHours(branch.openingHours || branch.storeHours) ||
            globalOpeningHours;

          const updatePayload = {
            vendorId: vendor._id,
            branchName: targetBranchName,
            phone: targetBranchPhone,
            email: branch.email || vendor.businessEmail || "",
            address: branch.address || "",
            area: branch.area || "",
            city: branch.city || "Karachi",
            zipCode: branch.zipCode || "",
            country: branch.country || "Pakistan",
            isActive: branch.isActive !== undefined ? branch.isActive : true,
            isOpen: branch.isOpen !== undefined ? branch.isOpen : true,
          };

          if (branch.longitude !== undefined && branch.latitude !== undefined) {
            updatePayload.location = {
              type: "Point",
              coordinates: [
                Number(branch.latitude) || 0,
                Number(branch.longitude) || 0,
              ],
            };
          }

          if (branchOpeningHours) {
            updatePayload.openingHours = branchOpeningHours;
          }

          const hasValidId =
            branch._id && mongoose.Types.ObjectId.isValid(branch._id);

          if (hasValidId) {
            // EXPLICIT UPDATE: Duplicate key error bachane ke liye pehle ID check karke direct update
            const existingBranch = await VendorBranch.findOne({
              _id: branch._id,
              vendorId: vendor._id,
            });
            if (existingBranch) {
              return await VendorBranch.findByIdAndUpdate(
                branch._id,
                { $set: updatePayload },
                { new: true },
              );
            }
          }

          // INSERT/UPSERT FOR NEW BRANCHES ONLY
          return await VendorBranch.findOneAndUpdate(
            { vendorId: vendor._id, branchName: targetBranchName },
            { $set: updatePayload },
            { new: true, upsert: true, setDefaultsOnInsert: true },
          );
        }),
      );
    }

    vendor.noOfBranches = updatedBranches.length;
    await vendor.save();

    // 8. Real-time Broadcast via Socket IO
    const io = req.app.get("io");
    if (io) {
      io.to(`vendor:${vendor._id}`).emit("vendorProfileUpdated", {
        vendorId: vendor._id,
        vendor,
        branches: updatedBranches,
      });
    }

    const vendorResponse = vendor.toObject();
    delete vendorResponse.password;

    return res.status(200).json({
      success: true,
      message: "Vendor profile and branches updated successfully",
      vendor: vendorResponse,
      branches: updatedBranches,
    });
  } catch (err) {
    console.error("UPDATE VENDOR PROFILE ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =====================================
// UPDATE VENDOR STATUS (draft / approve / reject / pending/ suspend)
// =====================================
exports.updateVendorStatus = async (req, res) => {
  try {
    const { status } = req.body;
    console.log("Status", status);
    const allowedStatuses = [
      "draft",
      "pending",
      "approved",
      "rejected",
      "suspended",
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid status",
      });
    }

    const vendor = await Vendor.findByIdAndUpdate(
      req.params.id,
      { verificationStatus: status },
      { new: true },
    );

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: `Vendor marked as ${status}`,
      vendor,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =====================================
// DELETE VENDOR
// =====================================
exports.deleteVendor = async (req, res) => {
  try {
    const vendor = await Vendor.findByIdAndDelete(req.params.id);

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor not found",
      });
    }

    // Keep the catalog consistent — a vendor's products can't exist without it
    await VendorBranch.deleteMany({ vendorId: vendor._id });
    await Product.deleteMany({ vendorId: vendor._id });
    await Deal.deleteMany({ vendorId: vendor._id });
    await Campaign.deleteMany({ vendorId: vendor._id });

    return res.status(200).json({
      success: true,
      message: "Vendor and its products deleted successfully",
    });
  } catch (err) {
    console.log("DELETE VENDOR ERROR:", err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =======================
// Get Vendors
// =======================
exports.getVendors = async (req, res) => {
  try {
    const { status, search, type, businessType } = req.query;

    const filter = {};

    // 1. Filter by Status (active/blocked)
    // if (status && status !== "all") {
    //   if (status === "blocked") filter.isBlocked = true;
    //   if (status === "active") filter.isBlocked = false;
    // }

    // 2. Filter by Vendor Type/Category (e.g. restaurant, grocery, etc.)
    if (type && type !== "all") {
      // RegEx se case-insensitive match (e.g. "restaurant" or "restaurants")
      filter.businessType = { $regex: new RegExp(type, "i") };
    }

    // 3. Filter by Business Type
    if (businessType && businessType !== "all") {
      filter.businessType = { $regex: new RegExp(businessType, "i") };
    }

    // The app's "All Restaurants" list only shows fast food, bakery, home chef
    // and food vendors. Admins still get every vendor, and ?businessType=mart or pharmacy still works.
    if (!filter.businessType && ["user", "customer"].includes(req.user?.role)) {
      filter.businessType = {
        $regex: /fast[\s_-]*food|bakery|home[\s_-]*chef|^\s*food\s*$/i,
      };
    }

    // 4. Search by Vendor Name
    if (search && search.trim() !== "") {
      filter.businessName = {
        $regex: search.trim().toLowerCase(),
        $options: "i",
      };
    }

    // Default: Fetches all vendors matching filters (or all vendors if filters are empty)
    const vendors = await Vendor.find(filter)
      // .select("businessName logo coverImage businessType rating businessDesicription description")
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      count: vendors.length,
      vendors,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =======================
// Get All Vendors
// =======================
exports.getAllVendors = async (req, res) => {
  try {
    const { status, search, type, page, limit } = req.query;

    const filter = {};

    // 1. Filter by Status (verificationStatus or blocked/active)
    if (status && status !== "all") {
      if (status === "blocked") {
        filter.isBlocked = true;
      } else if (status === "active") {
        filter.isBlocked = false;
      } else if (["pending", "approved", "rejected", "suspended", "draft"].includes(status)) {
        filter.verificationStatus = status;
      }
    }

    // 2. Filter by Vendor Type/Category (e.g. restaurant, grocery, etc.)
    if (type && type !== "all") {
      filter.businessType = { $regex: new RegExp(type, "i") };
    }

    // 3. Search by Vendor Name / Email / Phone / Owner
    if (search && search.trim() !== "") {
      const regex = new RegExp(search.trim(), "i");
      filter.$or = [
        { businessName: regex },
        { businessEmail: regex },
        { businessPhone: regex },
        { ownerName: regex },
        { category: regex },
      ];
    }

    const selectFields =
      "businessName businessEmail businessPhone ownerName logo coverImage businessType category rating businessDescription description verificationStatus status isBlocked isActive package payout createdAt";

    const shouldPaginate = page !== undefined || limit !== undefined;
    if (shouldPaginate) {
      const pageNum = Math.max(parseInt(page, 10) || 1, 1);
      const limitNum = Math.max(parseInt(limit, 10) || 10, 1);
      const skip = (pageNum - 1) * limitNum;

      const [vendors, total] = await Promise.all([
        Vendor.find(filter)
          .select(selectFields)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum),
        Vendor.countDocuments(filter),
      ]);

      return res.json({
        success: true,
        count: vendors.length,
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum) || 1,
        vendors,
      });
    }

    const vendors = await Vendor.find(filter)
      .select(selectFields)
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      count: vendors.length,
      total: vendors.length,
      page: 1,
      totalPages: 1,
      vendors,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =======================
// Get All Vendor By Id
// =======================
exports.getVendorById = async (req, res) => {
  try {
    const vendorId = req.params.id
      ? req.params.id
      : req.user?.id || req.user?._id || req.params.vendorId;

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor ID is required",
      });
    }

    const vendor = await Vendor.findById(vendorId);

    // FIX: Use findOne with vendorId field instead of findById
    const vendorBranch = await VendorBranch.findOne({ vendorId: vendorId });

    return res.status(200).json({
      success: true,
      vendor,
      vendorBranch,
    });
  } catch (err) {
    console.error("GET VENDOR BY ID ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =====================================
// Get Vendor Branches By Vendor ID
// =====================================
exports.getVendorBranchById = async (req, res) => {
  try {
    const vendorId = req.params.vendorId || req.user?._id || req.user?.id;

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor ID is required",
      });
    }

    // Query VendorBranch by foreign key reference 'vendorId'
    const vendorBranches = await VendorBranch.find({ vendorId }).lean();

    if (!vendorBranches || vendorBranches.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No branches found for this vendor",
        vendorBranches: [],
      });
    }

    return res.status(200).json({
      success: true,
      count: vendorBranches.length,
      vendorBranches,
    });
  } catch (err) {
    console.error("GET VENDOR BRANCHES ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =======================
// Get Vendor Profile
// =======================
exports.getVendorProfile = async (req, res) => {
  try {
    const vendorId = req.params.vendorId || req.user?.id;

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor ID is required",
      });
    }

    const vendor = await Vendor.findById(vendorId);
    const vendorBranch = await VendorBranch.find({ vendorId });

    res.json({
      success: true,
      vendor,
      vendorBranch,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

exports.getVendorDashboardOverview = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor authentication token missing",
      });
    }

    const vendorObjectId = new mongoose.Types.ObjectId(vendorId);
    const { timeframe = "weekly" } = req.query;

    // 1. Vendor Info
    const vendor = await Vendor.findById(vendorId).select(
      "businessName logo rating",
    );

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor account not found",
      });
    }

    // 2. Vendor Branch Info
    let vendorBranch = await VendorBranch.findOne({
      vendorId: vendorObjectId,
    }).select("isRushMode isOpen openingHours");

    if (!vendorBranch) {
      vendorBranch = await VendorBranch.findById(vendorId).select(
        "isRushMode isOpen openingHours",
      );
    }

    const openTime = vendorBranch?.openingHours?.monday?.open || "11:00";
    const closeTime = vendorBranch?.openingHours?.monday?.close || "12:00";

    // 3. Aggregate Orders Metrics & Correct Vendor-Specific Revenue
    const orderStats = await Order.aggregate([
      { $unwind: "$items" },
      {
        $lookup: {
          from: "products",
          localField: "items.productId",
          foreignField: "_id",
          as: "productDetails",
        },
      },
      {
        $unwind: { path: "$productDetails", preserveNullAndEmptyArrays: true },
      },
      {
        $lookup: {
          from: "deals",
          localField: "items.dealId",
          foreignField: "_id",
          as: "dealDetails",
        },
      },
      { $unwind: { path: "$dealDetails", preserveNullAndEmptyArrays: true } },
      // Tag if item belongs to this vendor and calculate item total securely
      {
        $addFields: {
          isThisVendorItem: {
            $or: [
              { $eq: ["$items.vendorId", vendorObjectId] },
              { $eq: ["$productDetails.vendorId", vendorObjectId] },
              { $eq: ["$productDetails.vendor", vendorObjectId] },
              { $eq: ["$dealDetails.vendorId", vendorObjectId] },
            ],
          },
          computedItemTotal: {
            $ifNull: [
              "$items.total",
              {
                $multiply: [
                  { $ifNull: ["$items.price", 0] },
                  { $ifNull: ["$items.quantity", 1] },
                ],
              },
            ],
          },
        },
      },
      // Group by Order ID to calculate vendor's exact share per order
      {
        $group: {
          _id: "$_id",
          status: { $first: "$status" },
          createdAt: { $first: "$createdAt" },
          stops: { $first: "$stops" },
          vendorOrderRevenue: {
            $sum: {
              $cond: ["$isThisVendorItem", "$computedItemTotal", 0],
            },
          },
          hasVendorItems: { $max: "$isThisVendorItem" },
          hasVendorStop: {
            $max: {
              $in: [vendorObjectId, { $ifNull: ["$stops.vendorId", []] }],
            },
          },
        },
      },
      // Filter orders belonging to this vendor
      {
        $match: {
          $expr: {
            $or: ["$hasVendorItems", "$hasVendorStop"],
          },
        },
      },
      // Group for overall dashboard metrics
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          deliveredOrders: {
            $sum: {
              $cond: [
                { $in: ["$status", ["completed", "delivered", "complete"]] },
                1,
                0,
              ],
            },
          },
          preparingOrders: {
            $sum: {
              $cond: [
                {
                  $in: [
                    "$status",
                    [
                      "preparing",
                      "confirmed",
                      "on_the_way",
                      "ongoing",
                      "arrived_at_vendor",
                      "picked_up",
                      "ready",
                    ],
                  ],
                },
                1,
                0,
              ],
            },
          },
          pendingOrders: {
            $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
          },
          cancelledOrders: {
            $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
          },
          totalRevenue: {
            $sum: {
              $cond: [
                { $in: ["$status", ["completed", "delivered", "complete"]]},
                "$vendorOrderRevenue",
                0,
              ],
            },
          },
        },
      },
    ]);

    const stats = orderStats[0] || {
      totalOrders: 0,
      deliveredOrders: 0,
      preparingOrders: 0,
      pendingOrders: 0,
      cancelledOrders: 0,
      totalRevenue: 0,
    };

    // 4. Weekly Chart Data (Vendor Specific)
    const rawChartData = await Order.aggregate([
      { $unwind: "$items" },
      {
        $lookup: {
          from: "products",
          localField: "items.productId",
          foreignField: "_id",
          as: "productDetails",
        },
      },
      {
        $unwind: { path: "$productDetails", preserveNullAndEmptyArrays: true },
      },
      {
        $lookup: {
          from: "deals",
          localField: "items.productId",
          foreignField: "_id",
          as: "dealDetails",
        },
      },
      { $unwind: { path: "$dealDetails", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "campaigns",
          localField: "items.productId",
          foreignField: "_id",
          as: "campaignDetails",
        },
      },
      { $unwind: { path: "$campaignDetails", preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          isThisVendorItem: {
            $or: [
              { $eq: ["$items.vendorId", vendorObjectId] },
              { $eq: ["$productDetails.vendorId", vendorObjectId] },
              { $eq: ["$productDetails.vendor", vendorObjectId] },
              { $eq: ["$dealDetails.vendorId", vendorObjectId] },
              { $eq: ["$campaignDetails.vendorId", vendorObjectId] },
            ],
          },
          computedItemTotal: {
  $ifNull: ["$items.total", 0],
}
        },
      },
      {
        $group: {
          _id: "$_id",
          status: { $first: "$status" },
          createdAt: { $first: "$createdAt" },
          vendorOrderRevenue: {
            $sum: {
              $cond: ["$isThisVendorItem", "$computedItemTotal", 0],
            },
          },
          hasVendorItems: { $max: "$isThisVendorItem" },
          hasVendorStop: {
            $max: {
              $in: [vendorObjectId, { $ifNull: ["$stops.vendorId", []] }],
            },
          },
        },
      },
      {
        $match: {
          status: { $in: ["delivered", "completed", "complete"] },
          $expr: {
            $or: ["$hasVendorItems", "$hasVendorStop"],
          },
        },
      },
      {
        $group: {
         _id: { $dayOfWeek: { date: "$createdAt", timezone: "+05:00" } },
          total: { $sum: "$vendorOrderRevenue" },
        },
      },
    ]);

    console.log(rawChartData);

    const daysLookup = {
      2: "Mon",
      3: "Tue",
      4: "Wed",
      5: "Thu",
      6: "Fri",
      7: "Sat",
      1: "Sun",
    };

    const fullWeekChart = [
      { label: "Mon", amount: 0 },
      { label: "Tue", amount: 0 },
      { label: "Wed", amount: 0 },
      { label: "Thu", amount: 0 },
      { label: "Fri", amount: 0 },
      { label: "Sat", amount: 0 },
      { label: "Sun", amount: 0 },
    ];

    let maxSalesAmount = 0;
    let peakDayName = "N/A";

    rawChartData.forEach((dbItem) => {
      const dayName = daysLookup[dbItem._id];
      const chartItem = fullWeekChart.find((d) => d.label === dayName);
      if (chartItem) {
        chartItem.amount = dbItem.total || 0;
        if (dbItem.total > maxSalesAmount) {
          maxSalesAmount = dbItem.total;
          peakDayName = dayName;
        }
      }
    });

    // 5. Response
    return res.status(200).json({
      success: true,
      message: "Vendor overview retrieved successfully",
      data: {
        vendor: {
          id: vendor._id,
          name: vendor.businessName || "",
          logo: vendor.logo || "",
          timings: { openTime, closeTime },
          isRushMode: vendorBranch ? Boolean(vendorBranch.isRushMode) : false,
          isOpen: vendorBranch ? Boolean(vendorBranch.isOpen) : false,
          rating: vendor.rating?.average || 0.0,
          totalRatingsCount: vendor.rating?.count || 0,
        },
        filter: timeframe,
        revenue: {
          totalAmount: stats.totalRevenue,
          currency: "pkr",
          peakDay: {
            day: peakDayName,
            amount: maxSalesAmount,
            note:
              maxSalesAmount > 0
                ? `Highest revenue recorded on ${peakDayName}`
                : "No revenue recorded for this period",
          },
          percentageChange: 0,
          chartData: fullWeekChart,
        },
        orders: {
          total: stats.totalOrders,
          completed: stats.deliveredOrders,
          preparing: stats.preparingOrders,
          pending: stats.pendingOrders,
          cancelled: stats.cancelledOrders,
          statusNote:
            stats.cancelledOrders === 0
              ? `No orders cancelled in this ${timeframe}.`
              : `${stats.cancelledOrders} order(s) cancelled.`,
        },
        dealsAndCampaigns: {
          totalDealsSoldUnits: 0,
          totalDealsRevenue: 0,
          topSoldDeals: [],
        },
      },
    });
  } catch (error) {
    console.error("Dashboard Overview Error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error fetching vendor overview",
      error: error.message,
    });
  }
};

// ==========================================
// Vendor Performance (FULL DYNAMIC & WORKING)
// ==========================================
exports.getVendorPerformance = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;
    const { timeframe = "weekly" } = req.query; // daily, weekly, monthly, yearly

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor authentication token missing",
      });
    }

    const vendorObjectId = new mongoose.Types.ObjectId(vendorId);

    // 1. Calculate Date Ranges (Current vs Previous Period)
    const now = new Date();
    let currentPeriodStart = new Date(now);
    let previousPeriodStart = new Date(now);
    let previousPeriodEnd = new Date(now);

    if (timeframe === "daily") {
      currentPeriodStart.setHours(0, 0, 0, 0);
      previousPeriodEnd = new Date(currentPeriodStart);
      previousPeriodStart = new Date(currentPeriodStart);
      previousPeriodStart.setDate(previousPeriodStart.getDate() - 1);
    } else if (timeframe === "weekly") {
      currentPeriodStart.setDate(now.getDate() - 7);
      previousPeriodEnd.setDate(now.getDate() - 7);
      previousPeriodStart.setDate(now.getDate() - 14);
    } else if (timeframe === "monthly") {
      currentPeriodStart.setMonth(now.getMonth() - 1);
      previousPeriodEnd.setMonth(now.getMonth() - 1);
      previousPeriodStart.setMonth(now.getMonth() - 2);
    } else if (timeframe === "yearly") {
      currentPeriodStart.setFullYear(now.getFullYear() - 1);
      previousPeriodEnd.setFullYear(now.getFullYear() - 1);
      previousPeriodStart.setFullYear(now.getFullYear() - 2);
    }

    // Helper pipeline stage for vendor order aggregation with accurate item-level revenue
    const getVendorOrdersPipeline = (startDate, endDate) => [
      { $match: { createdAt: { $gte: startDate, $lte: endDate } } },
      { $unwind: "$items" },
      {
        $lookup: {
          from: "products",
          localField: "items.productId",
          foreignField: "_id",
          as: "productDetails",
        },
      },
      {
        $unwind: { path: "$productDetails", preserveNullAndEmptyArrays: true },
      },
      {
        $lookup: {
          from: "deals",
          localField: "items.productId",
          foreignField: "_id",
          as: "dealDetails",
        },
      },
      {
        $unwind: { path: "$dealDetails", preserveNullAndEmptyArrays: true },
      },
      {
        $lookup: {
          from: "campaigns",
          localField: "items.productId",
          foreignField: "_id",
          as: "campaignDetails",
        },
      },
      {
        $unwind: { path: "$campaignDetails", preserveNullAndEmptyArrays: true },
      },
      {
        $addFields: {
          isThisVendorItem: {
            $or: [
              { $eq: ["$items.vendorId", vendorObjectId] },
              { $eq: ["$productDetails.vendorId", vendorObjectId] },
              { $eq: ["$productDetails.vendor", vendorObjectId] },
              { $eq: ["$dealDetails.vendorId", vendorObjectId] },
              { $eq: ["$campaignDetails.vendorId", vendorObjectId] },
            ],
          },
          computedItemTotal: {
  $ifNull: ["$items.total", 0],
}
        },
      },
      {
        $match: {
          status: {$in: ["completed", "delivered", "complete"] },
          $expr: {
            $or: [
              "$isThisVendorItem",
              { $in: [vendorObjectId, { $ifNull: ["$stops.vendorId", []] }] },
            ],
          },
        },
      },
      {
        $group: {
          _id: "$_id",
          createdAt: { $first: "$createdAt" },
          vendorOrderRevenue: {
            $sum: {
              $cond: ["$isThisVendorItem", "$computedItemTotal", 0],
            },
          },
        },
      },
    ];

    // 2. Fetch Current & Previous Period Aggregations Parallelly
    const [currentMetrics, previousMetrics] = await Promise.all([
      Order.aggregate([
        ...getVendorOrdersPipeline(currentPeriodStart, now),
        {
          $group: {
            _id: null,
            totalOrdersCount: { $sum: 1 },
            totalRevenue: { $sum: "$vendorOrderRevenue" },
          },
        },
      ]),
      Order.aggregate([
        ...getVendorOrdersPipeline(previousPeriodStart, previousPeriodEnd),
        {
          $group: {
            _id: null,
            totalOrdersCount: { $sum: 1 },
            totalRevenue: { $sum: "$vendorOrderRevenue" },
          },
        },
      ]),
    ]);

    const curr = currentMetrics[0] || { totalOrdersCount: 0, totalRevenue: 0 };
    const prev = previousMetrics[0] || { totalOrdersCount: 0, totalRevenue: 0 };

    // 3. Growth Percentage Formula
    const calculateGrowth = (currentVal, previousVal) => {
      if (previousVal === 0) return currentVal > 0 ? 100 : 0;
      const growth = ((currentVal - previousVal) / previousVal) * 100;
      return parseFloat(growth.toFixed(1));
    };

    const ordersGrowth = calculateGrowth(
      curr.totalOrdersCount,
      prev.totalOrdersCount,
    );
    const revenueGrowth = calculateGrowth(curr.totalRevenue, prev.totalRevenue);

    // 4. Generate Dynamic Chart Data (Handles Daily, Weekly, Monthly, Yearly)
    let chartDataFormatted = [];

    if (timeframe === "daily") {
      // Hourly Sales Breakdown for Today (00:00 to 23:00)
      const rawChartData = await Order.aggregate([
        ...getVendorOrdersPipeline(currentPeriodStart, now),
        {
          $group: {
            _id: { $hour: "$createdAt" },
            totalSales: { $sum: "$vendorOrderRevenue" },
          },
        },
      ]);

      const hoursList = [0, 4, 8, 12, 16, 20];
      chartDataFormatted = hoursList.map((hr) => {
        const found = rawChartData.filter(
          (item) => item._id >= hr && item._id < hr + 4,
        );
        const sales = found.reduce((sum, item) => sum + item.totalSales, 0);
        const label = `${String(hr).padStart(2, "0")}:00`;
        return { day: label, sales };
      });
    } else {
      // Day-of-Week Sales Breakdown
      const rawChartData = await Order.aggregate([
        ...getVendorOrdersPipeline(currentPeriodStart, now),
        {
          $group: {
            _id: { $dayOfWeek: { date: "$createdAt", timezone: "+05:00" } }, // 1=Sun, 2=Mon...
            totalSales: { $sum: "$vendorOrderRevenue" },
          },
        },
      ]);

      const daysLookup = {
        2: "Mon",
        3: "Tue",
        4: "Wed",
        5: "Thu",
        6: "Fri",
        7: "Sat",
        1: "Sun",
      };

      const daysOrder = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      chartDataFormatted = daysOrder.map((dayName) => {
        const dbDayIndex = Object.keys(daysLookup).find(
          (key) => daysLookup[key] === dayName,
        );
        const found = rawChartData.find(
          (item) => item._id === Number(dbDayIndex),
        );
        return {
          day: dayName,
          sales: found ? found.totalSales : 0,
        };
      });
    }

    const totalSalesForPeriod = chartDataFormatted.reduce(
      (sum, item) => sum + item.sales,
      0,
    );

    // 5. Final API Output
    return res.status(200).json({
      success: true,
      message: "Performance data fetched successfully",
      data: {
        filter: timeframe,
        totalOrders: {
          count: curr.totalOrdersCount,
          growthPercentage: Math.abs(ordersGrowth),
          isPositive: ordersGrowth >= 0,
          formattedGrowth: `${ordersGrowth >= 0 ? "+" : "-"}${Math.abs(ordersGrowth)}%`,
        },
        totalRevenue: {
          amount: curr.totalRevenue,
          formattedAmount: `Rs. ${curr.totalRevenue.toLocaleString()}`,
          currency: "PKR",
          growthPercentage: Math.abs(revenueGrowth),
          isPositive: revenueGrowth >= 0,
          formattedGrowth: `${revenueGrowth >= 0 ? "+" : "-"}${Math.abs(revenueGrowth)}%`,
        },
        salesPerformance: {
          periodLabel:
            timeframe === "daily"
              ? "Today"
              : timeframe === "weekly"
                ? "This Week"
                : timeframe === "monthly"
                  ? "This Month"
                  : "This Year",
          totalPeriodSales: totalSalesForPeriod,
          formattedTotalPeriodSales: `Rs. ${totalSalesForPeriod.toLocaleString()}`,
          chartData: chartDataFormatted,
        },
      },
    });
  } catch (error) {
    console.error("GET VENDOR PERFORMANCE ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch performance data",
      error: error.message,
    });
  }
};

exports.vendorsMenu = async (req, res) => {
  try {
    let vendorId;
    if (!req.params?.vendorId) {
      vendorId = req.user?.id || req.user?._id;
    } else {
      vendorId = req.params?.vendorId;
    }

    if (!vendorId || !mongoose.Types.ObjectId.isValid(vendorId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Vendor ID format",
      });
    }

    const now = new Date();

    const vendorObjectId = new mongoose.Types.ObjectId(vendorId);

    // 1. Fetch Deals, Special Types, Vendor Schema, & Products Grouped by Category
    const [
      campaignsGrouped,
      dealsGrouped,
      productsByType,
      vendorDoc,
      productsByCategory,
    ] = await Promise.all([
      // Group Active Campaigns by campaignType for this Vendor
      Campaign.aggregate([
        { $match: { vendorId: vendorObjectId, isActive: true } },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: "$campaignType",
            items: {
              $push: {
                _id: "$_id",
                name: "$campaignName",
                description: "$description",
                banner: "$campaignBanner",
                campaignType: "$campaignType",
                offerType: "$offerDetails.offerType",
                discountType: "$offerDetails.discountType",
                discountValue: "$offerDetails.discountValue",
                originalPrice: "$offerDetails.originalPrice",
                price: "$offerDetails.dealPrice", // Standardizing field as 'price' for UI
                comboName: "$offerDetails.comboName",
                buyQuantity: "$offerDetails.buyQuantity",
                getQuantity: "$offerDetails.getQuantity",
                applicableProducts: "$applicableProducts",
                applicableCategories: "$applicableCategories",
              },
            },
          },
        },
        { $project: { items: { $slice: ["$items", 10] } } },
      ]),

      // Group Active Deals by dealType for this Vendor
      Deal.aggregate([
        { $match: { vendorId: vendorObjectId, isActive: true } },
        { $sort: { isFeatured: -1, createdAt: -1 } },
        {
          $group: {
            _id: "$dealType",
            items: {
              $push: {
                _id: "$_id",
                name: "$title",
                image: "$image",
                originalPrice: "$originalPrice",
                discountPrice: "$discountPrice",
                dealType: "$dealType",
              },
            },
          },
        },
        { $project: { items: { $slice: ["$items", 10] } } },
      ]),

      // Group Special Product Types
      Product.aggregate([
        {
          $match: {
            vendorId: vendorObjectId,
            type: { $in: ["special", "popular", "featured", "new"] },
            //  endDate : { $gte: now }
          },
        },
        {
          $group: {
            _id: "$type",
            items: {
              $push: {
                _id: "$_id",
                name: "$name",
                description: "$description",
                price: "$price",
                images: "$images",
                isFavourite: "$isFavourite",
                isAvailable: "$isAvailable",
                rating: "$rating",
              },
            },
          },
        },
        { $project: { items: { $slice: ["$items", 10] } } },
      ]),

      // Fetch Vendor Document
      Vendor.findById(vendorObjectId).select("categories").lean(),

      // Fetch ALL Regular Products Grouped by Category in Database
      Product.aggregate([
        { $match: { vendorId: vendorObjectId } },
        {
          $group: {
            _id: "$category",
            products: {
              $push: {
                _id: "$_id",
                name: "$name",
                description: "$description",
                price: "$price",
                images: "$images",
                isFavourite: "$isFavourite",
                isAvailable: "$isAvailable",
                rating: "$rating",
              },
            },
          },
        },
      ]),
    ]);

    // 2. Maps for quick lookups
    const dealMap = {};
    dealsGrouped.forEach((d) => (dealMap[d._id] = d.items));

    const campaignMap = {};
    campaignsGrouped.forEach((c) => (campaignMap[c._id] = c.items));

    const productTypeMap = {};
    productsByType.forEach((p) => (productTypeMap[p._id] = p.items));

    const categoryProductMap = {};
    productsByCategory.forEach((c) => {
      if (c._id) categoryProductMap[c._id.toString()] = c.products;
    });

    const categoriesResponse = [];

    // 3. Section 1: Deals
    const dealTypes = [
      { key: "Offer Deal", label: "Offer Deals" },
      { key: "Bogo Deal", label: "Bogo Deals" },
      { key: "Combo Deal", label: "Combo Deals" },
      { key: "Flash Deal", label: "Flash Deals" },
      { key: "Seasonal Deal", label: "Seasonal Deals" },
      { key: "Free Delivery Deal", label: "Free Delivery Deals" },
      { key: "Daily Deal", label: "Daily Deals" },
    ];

    dealTypes.forEach(({ key, label }) => {
      if (dealMap[key] && dealMap[key].length > 0) {
        categoriesResponse.push({
          _id: new mongoose.Types.ObjectId(),
          categoryName: label,
          products: dealMap[key],
        });
      }
    });

    // 3. Section 1: Deals
    const campaignType = [
      { key: "flash_deal", label: "Flash Deals" },
      { key: "bogo_deal", label: "Bogo Deals" },
      { key: "combo_deal", label: "Combo Deals" },
      { key: "discount_deal", label: "Discount Deals" },
      { key: "free_delivery_deal", label: "Free Delivery Deals" },
      { key: "payment_card_deal", label: "Payment Card Deals" },
      { key: "custom_deal", label: "Custom Deals" },
    ];

    campaignType.forEach(({ key, label }) => {
      if (campaignMap[key] && campaignMap[key].length > 0) {
        categoriesResponse.push({
          _id: new mongoose.Types.ObjectId(),
          categoryName: label,
          products: campaignMap[key],
        });
      }
    });

    // 4. Section 2: Special Product Types
    const productTypes = [
      { key: "special", label: "Special Items" },
      { key: "popular", label: "Popular Items" },
      { key: "featured", label: "Featured Items" },
      { key: "new", label: "New Items" },
    ];

    productTypes.forEach(({ key, label }) => {
      if (productTypeMap[key] && productTypeMap[key].length > 0) {
        categoriesResponse.push({
          _id: new mongoose.Types.ObjectId(),
          categoryName: label,
          products: productTypeMap[key],
        });
      }
    });

    // 5. Section 3: Vendor Categories (With Dynamic Fallback)
    const storeCategories = vendorDoc?.categories || vendorDoc?.category || [];
    const addedCategories = new Set();

    if (storeCategories.length > 0) {
      storeCategories.forEach((cat) => {
        const catName =
          typeof cat === "string" ? cat : cat.categoryName || cat.name;
        if (catName) {
          addedCategories.add(catName.toString());
          categoriesResponse.push({
            _id: cat._id || new mongoose.Types.ObjectId(),
            categoryName: catName,
            products: categoryProductMap[catName.toString()] || [],
          });
        }
      });
    }

    // Auto-Fallback: Push remaining product categories directly from Product collection
    Object.keys(categoryProductMap).forEach((catName) => {
      if (!addedCategories.has(catName)) {
        categoriesResponse.push({
          _id: new mongoose.Types.ObjectId(),
          categoryName: catName,
          products: categoryProductMap[catName],
        });
      }
    });

    return res.status(200).json({
      success: true,
      vendorId: vendorId.toString(),
      categories: categoriesResponse,
    });
  } catch (err) {
    console.error("GET VENDOR MENU ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

exports.vendorMenu = async (req, res) => {
  try {
    //  const now = new Date();
    let vendorId;
    if (!req.params?.vendorId) {
      vendorId = req.user?.id || req.user?._id;
    } else {
      vendorId = req.params?.vendorId;
    }

    if (!vendorId || !mongoose.Types.ObjectId.isValid(vendorId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Vendor ID format",
      });
    }

    const vendorObjectId = new mongoose.Types.ObjectId(vendorId);
    const now = new Date();

    // 1. Fetch Parallel Data
    const [
      campaignsGrouped,
      dealsGrouped,
      productsByType,
      vendorDoc,
      productsByCategory,
      activeStorewidePromos,
      specificDeals,
    ] = await Promise.all([
      // Group Active Campaigns
      Campaign.aggregate([
        {
          $match: {
            vendorId: vendorObjectId,
            isActive: true,
            endDate: { $gte: now },
          },
        },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: "$campaignType",
            items: {
              $push: {
                _id: "$_id",
                name: "$campaignName",
                description: "$description",
                banner: "$campaignBanner",
                campaignType: "$campaignType",
                price: "$offerDetails.dealPrice",
                discountValue: "$offerDetails.discountValue",
                appliesTo: "$offerDetails.appliesTo",
                offerType: "$offerDetails.offerType",
                discountType: "$offerDetails.discountType",
              },
            },
          },
        },
        { $project: { items: { $slice: ["$items", 10] } } },
      ]),

      // Group Active Deals
      Deal.aggregate([
        {
          $match: {
            vendorId: vendorObjectId,
            isActive: true,
            endDate: { $gte: now },
          },
        },
        { $sort: { isFeatured: -1, createdAt: -1 } },
        {
          $group: {
            _id: "$dealType",
            items: {
              $push: {
                _id: "$_id",
                name: "$dealName",
                image: "$dealBanner",
                price: "$offerDetails.dealPrice",
                dealType: "$dealType",
                discountValue: "$offerDetails.discountValue",
                appliesTo: "$offerDetails.appliesTo",
                offerType: "$offerDetails.offerType",
                discountType: "$offerDetails.discountType",
              },
            },
          },
        },
        { $project: { items: { $slice: ["$items", 10] } } },
      ]),

      // Group Special Product Types
      Product.aggregate([
        {
          $match: {
            vendorId: vendorObjectId,
            type: { $in: ["special", "popular", "featured", "new"] },
          },
        },
        {
          $group: {
            _id: "$type",
            items: {
              $push: {
                _id: "$_id",
                name: "$name",
                description: "$description",
                price: "$price",
                images: "$images",
                isFavourite: "$isFavourite",
                isAvailable: "$isAvailable",
                rating: "$rating",
                category: "$category",
              },
            },
          },
        },
        { $project: { items: { $slice: ["$items", 10] } } },
      ]),

      // Fetch Vendor Document
      Vendor.findById(vendorObjectId).select("categories").lean(),

      // Group Products by Category
      Product.aggregate([
        { $match: { vendorId: vendorObjectId } },
        {
          $group: {
            _id: "$category",
            products: {
              $push: {
                _id: "$_id",
                name: "$name",
                description: "$description",
                price: "$price",
                images: "$images",
                isFavourite: "$isFavourite",
                isAvailable: "$isAvailable",
                rating: "$rating",
                category: "$category",
              },
            },
          },
        },
      ]),

      // 📌 FETCH ACTIVE STORE-WIDE FLASH DEALS & DISCOUNT DEALS ONLY
      Promise.all([
        Deal.find({
          vendorId: vendorObjectId,
          isActive: true,
          appliesTo: "all_items",
          dealType: { $in: ["flash_deal", "discount_deal"] },
          startDate: { $lte: now },
          endDate: { $gte: now },
        }).lean(),
        Campaign.find({
          vendorId: vendorObjectId,
          isActive: true,
          appliesTo: "all_items",
          campaignType: { $in: ["flash_deal", "discount_deal"] },
          startDate: { $lte: now },
          endDate: { $gte: now },
        }).lean(),
      ]).then(([d, c]) => [...d, ...c]),

      // Active deals on specific products
      Deal.find(activeSpecificDealsQuery(now)).lean(),
    ]);

    // 2. Determine Best Active Storewide Discount (If Any)
    let activeStorewideDeal = null;
    let maxDiscountPercent = 0;

    activeStorewidePromos.forEach((promo) => {
      const offer = promo.offerDetails || {};
      const val = Number(offer.discountValue || promo.discountValue || 0);

      if (val > maxDiscountPercent) {
        maxDiscountPercent = val;
        activeStorewideDeal = promo;
      }
    });

    // Helper: Enrich product card ONLY if storewide deal is active
    const applyStorewideDeal = (product) => {
      let discountPrice = product.price;
      let hasActiveDeal = false;
      let tag = null;

      // A deal on this exact product wins over a storewide deal
      const specificDeal = getSpecificDealPrice(product, specificDeals);

      if (specificDeal) {
        ({ discountPrice, hasActiveDeal, tag } = specificDeal);
      } else if (activeStorewideDeal && maxDiscountPercent > 0) {
        const offer = activeStorewideDeal.offerDetails || {};
        const discountType =
          offer.discountType ||
          activeStorewideDeal.discountType ||
          "percentage";
        const maxCap = Number(offer.maxDiscountAmount || 0);

        if (discountType === "percentage") {
          let calculatedDiscount = (product.price * maxDiscountPercent) / 100;
          if (maxCap > 0)
            calculatedDiscount = Math.min(calculatedDiscount, maxCap);

          discountPrice = Math.max(
            0,
            Math.round(product.price - calculatedDiscount),
          );
          tag = `${maxDiscountPercent}% OFF`;
          hasActiveDeal = true;
        } else if (
          discountType === "fixed_amount" ||
          discountType === "fixed"
        ) {
          const fixVal = Number(
            offer.discountValue || activeStorewideDeal.discountValue || 0,
          );
          if (fixVal > 0) {
            discountPrice = Math.max(0, product.price - fixVal);
            tag = `Rs. ${fixVal} OFF`;
            hasActiveDeal = true;
          }
        }
      }

      // Short & Clean Item JSON Output
      return {
        _id: product._id,
        name: product.name,
        description: product.description || "",
        price: product.price,
        discountPrice,
        hasActiveDeal,
        tag,
        images: product.images || [],
        isFavourite: Boolean(product.isFavourite),
        isAvailable: Boolean(product.isAvailable),
        rating: product.rating || { average: 0, count: 0 },
      };
    };

    // 3. Construct Final Category Response List
    const dealMap = {};
    dealsGrouped.forEach((d) => (dealMap[d._id] = d.items));

    const campaignMap = {};
    campaignsGrouped.forEach((c) => (campaignMap[c._id] = c.items));

    const productTypeMap = {};
    productsByType.forEach(
      (p) => (productTypeMap[p._id] = p.items.map(applyStorewideDeal)),
    );

    const categoryProductMap = {};
    productsByCategory.forEach((c) => {
      if (c._id) {
        categoryProductMap[c._id.toString()] =
          c.products.map(applyStorewideDeal);
      }
    });

    const categoriesResponse = [];

    // Section A: Deals
    const dealTypes = [
      { key: "flash_deal", label: "Flash Deals" },
      { key: "discount_deal", label: "Discount Deals" },
      { key: "bogo_deal", label: "Bogo Deals" },
      { key: "combo_deal", label: "Combo Deals" },
      { key: "free_delivery", label: "Free Delivery Deals" },
    ];

    dealTypes.forEach(({ key, label }) => {
      if (dealMap[key] && dealMap[key].length > 0) {
        categoriesResponse.push({
          _id: new mongoose.Types.ObjectId(),
          categoryName: label,
          products: dealMap[key],
        });
      }
    });

    // Section B: Campaigns
    const campaignTypes = [
      { key: "flash_deal", label: "Flash Deals" },
      { key: "bogo_deal", label: "Bogo Deals" },
      { key: "combo_deal", label: "Combo Deals" },
      { key: "discount_deal", label: "Discount Deals" },
      { key: "free_delivery_deal", label: "Free Delivery Deals" },
    ];

    campaignTypes.forEach(({ key, label }) => {
      if (campaignMap[key] && campaignMap[key].length > 0) {
        if (!categoriesResponse.some((c) => c.categoryName === label)) {
          categoriesResponse.push({
            _id: new mongoose.Types.ObjectId(),
            categoryName: label,
            products: campaignMap[key],
          });
        }
      }
    });

    // Section C: Special Items
    const productTypes = [
      { key: "special", label: "Special Items" },
      { key: "popular", label: "Popular Items" },
      { key: "featured", label: "Featured Items" },
      { key: "new", label: "New Items" },
    ];

    productTypes.forEach(({ key, label }) => {
      if (productTypeMap[key] && productTypeMap[key].length > 0) {
        categoriesResponse.push({
          _id: new mongoose.Types.ObjectId(),
          categoryName: label,
          products: productTypeMap[key],
        });
      }
    });

    // Section D: Vendor Categories
    const storeCategories = vendorDoc?.categories || vendorDoc?.category || [];
    const addedCategories = new Set();

    if (storeCategories.length > 0) {
      storeCategories.forEach((cat) => {
        const catName =
          typeof cat === "string" ? cat : cat.categoryName || cat.name;
        if (catName) {
          addedCategories.add(catName.toString());
          categoriesResponse.push({
            _id: cat._id || new mongoose.Types.ObjectId(),
            categoryName: catName,
            products: categoryProductMap[catName.toString()] || [],
          });
        }
      });
    }

    // Auto Fallback for uncategorized products
    Object.keys(categoryProductMap).forEach((catName) => {
      if (!addedCategories.has(catName)) {
        categoriesResponse.push({
          _id: new mongoose.Types.ObjectId(),
          categoryName: catName,
          products: categoryProductMap[catName],
        });
      }
    });

    return res.status(200).json({
      success: true,
      vendorId: vendorId.toString(),
      categories: categoriesResponse,
    });
  } catch (err) {
    console.error("GET VENDOR MENU ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

exports.vendorMenuProducts = async (req, res) => {
  try {
    let vendorId = req.params?.vendorId || req.user?.id || req.user?._id;
    const { categoryName } = req.query;

    if (!vendorId || !mongoose.Types.ObjectId.isValid(vendorId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Vendor ID format",
      });
    }

    if (!categoryName) {
      return res.status(400).json({
        success: false,
        message: "categoryName query parameter is required",
      });
    }

    const vendorObjectId = new mongoose.Types.ObjectId(vendorId);
    const cleanCategory = categoryName.trim().toLowerCase();
    let products = [];
    const now = new Date();

    // Adds the deal price to products that have their own active deal
    const addSpecificDeals = async (list) => {
      const deals = await Deal.find(activeSpecificDealsQuery(now)).lean();
      return list.map((p) => ({ ...p, ...getSpecificDealPrice(p, deals) }));
    };

    // Map Special Badges
    const specialTypeMap = {
      "popular items": "popular",
      popular: "popular",
      "featured items": "featured",
      featured: "featured",
      "new items": "new",
      new: "new",
      "special items": "special",
      special: "special",
    };

    // Map Campaign Types
    const campaignTypeMap = {
      "flash deals": "flash_deal",
      flash_deal: "flash_deal",
      "bogo deals": "bogo_deal",
      bogo_deal: "bogo_deal",
      "combo deals": "combo_deal",
      combo_deal: "combo_deal",
      "discount deals": "discount_deal",
      discount_deal: "discount_deal",
      "free delivery deals": "free_delivery_deal",
      free_delivery_deal: "free_delivery_deal",
      "payment card deals": "payment_card_deal",
      payment_card_deal: "payment_card_deal",
      "custom deals": "custom_deal",
      custom_deal: "custom_deal",
    };

    // 1. Check if Category is Special Product Type
    if (specialTypeMap[cleanCategory]) {
      products = await Product.find({
        vendorId: vendorObjectId,
        type: specialTypeMap[cleanCategory],
      })
        .select(
          "name description price images isFavourite rating category type",
        )
        .lean();
      products = await addSpecificDeals(products);
    }
    // 2. Check if Category is a Campaign
    // else if (campaignTypeMap[cleanCategory]) {
    //   const campaigns = await Campaign.find({
    //     vendorId: vendorObjectId,
    //     campaignType: campaignTypeMap[cleanCategory],
    //     isActive: true,
    //   }).lean();

    //   products = campaigns.map((c) => ({
    //     _id: c._id,
    //     name: c.campaignName,
    //     description: c.description,
    //     banner: c.campaignBanner,
    //     campaignType: c.campaignType,
    //     discountType: c.offerDetails?.discountType,
    //     discountValue: c.offerDetails?.discountValue,
    //     originalPrice: c.offerDetails?.originalPrice || 0,
    //     price: c.offerDetails?.dealPrice || 0,
    //     applicableProducts: c.applicableProducts || [],
    //     applicableCategories: c.applicableCategories || [],
    //     isCampaign: true,
    //   }));
    // }

    // 2. Check if Category is a Campaign
    else if (campaignTypeMap[cleanCategory]) {
      const [campaigns, deals] = await Promise.all([
        Campaign.find({
          vendorId: vendorObjectId,
          campaignType: campaignTypeMap[cleanCategory],
          isActive: true,
        }).lean(),
        Deal.find({
          $or: [{ vendorId: vendorObjectId }, { vendorIds: vendorObjectId }],
          dealType: campaignTypeMap[cleanCategory],
          isActive: true,
          startDate: { $lte: now },
          endDate: { $gte: now },
        }).lean(),
      ]);

      // Extract all applicable product ObjectIds across campaigns
      const allProductIds = [...campaigns, ...deals]
        .flatMap((c) => (c.applicableProducts || []).map(getProductId))
        .filter(Boolean);

      // Fetch product details for all applicable IDs in a single DB query
      const productsList = await Product.find({
        _id: { $in: allProductIds },
      })
        .select(
          "name description price images isFavourite rating category type",
        )
        .lean();

      // Create a quick lookup map
      const productMap = {};
      productsList.forEach((p) => {
        productMap[p._id.toString()] = p;
      });

      // Map campaigns with populated applicable products
      products = campaigns.map((c) => ({
        _id: c._id,
        name: c.campaignName,
        description: c.description,
        banner: c.campaignBanner,
        campaignType: c.campaignType,
        discountType: c.offerDetails?.discountType,
        discountValue: c.offerDetails?.discountValue,
        originalPrice: c.offerDetails?.originalPrice || 0,
        price: c.offerDetails?.dealPrice || 0,
        applicableCategories: c.applicableCategories || [],
        applicableProducts: (c.applicableProducts || [])
          .map((item) => productMap[getProductId(item)])
          .filter(Boolean), // Remove any un-matched or null items
        isCampaign: true,
      }));

      // Deals use the same shape as campaigns
      products.push(
        ...deals.map((d) => ({
          _id: d._id,
          name: d.dealName,
          description: d.description,
          banner: d.dealBanner,
          dealType: d.dealType,
          discountType: d.offerDetails?.discountType,
          discountValue: d.offerDetails?.discountValue,
          originalPrice: d.offerDetails?.originalPrice || 0,
          price: d.offerDetails?.dealPrice || 0,
          applicableCategories: d.applicableCategories || [],
          applicableProducts: (d.applicableProducts || [])
            .map((item) => productMap[getProductId(item)])
            .filter(Boolean),
          isDeal: true,
        })),
      );
    }
    // 3. Check if Category is a Deal
    else if (cleanCategory.includes("deal")) {
      const deals = await Deal.find({
        vendorId: vendorObjectId,
        isActive: true,
        $or: [
          { dealType: { $regex: new RegExp(`^${categoryName}$`, "i") } },
          { title: { $regex: new RegExp(`^${categoryName}$`, "i") } },
        ],
      }).lean();

      products = deals.map((d) => ({
        _id: d._id,
        name: d.title,
        image: d.image,
        originalPrice: d.originalPrice,
        price: d.discountPrice,
        dealType: d.dealType,
        isDeal: true,
      }));
    }
    // 4. Fallback to Regular Product Category (e.g., "fast-food", "chinese", "burgers")
    else {
      const catRegex = createFlexibleRegex(cleanCategory);

      products = await Product.find({
        vendorId: vendorObjectId,
        ...(catRegex ? { category: catRegex } : {}),
      })
        .select(
          "name description price images isFavourite rating category type",
        )
        .lean();
      products = await addSpecificDeals(products);
    }

    return res.status(200).json({
      success: true,
      vendorId: vendorId.toString(),
      categoryName: categoryName,
      count: products.length,
      products,
    });
  } catch (err) {
    console.error("GET VENDOR MENU PRODUCTS ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// exports.toggleRushMode = async (req, res) => {
//   try {
//     const vendorId = req.user?.id || req.user?._id;

//     if (!vendorId) {
//       return res.status(400).json({
//         success: false,
//         message: "Vendor ID missing from authentication token",
//       });
//     }

//     // 1. Fetch main Vendor details for metadata
//     const vendor = await Vendor.findById(vendorId).select(
//       "businessName isActive",
//     );

//     if (!vendor) {
//       return res.status(404).json({
//         success: false,
//         message: "Vendor account not found",
//       });
//     }

//     // 2. Fetch current VendorBranch state (using vendorId ref or direct ID)
//     let branch = await VendorBranch.findOne({ vendorId: vendorId }).select(
//       "isRushMode",
//     );

//     // Fallback: If vendorId is itself the Branch ID
//     if (!branch) {
//       branch = await VendorBranch.findById(vendorId).select("isRushMode");
//     }

//     if (!branch) {
//       return res.status(404).json({
//         success: false,
//         message: "Vendor branch not found",
//       });
//     }

//     // 3. Determine target status
//     const currentRushState = Boolean(branch.isRushMode);

//     let targetRushState;
//     if (req.body && typeof req.body.isRushMode === "boolean") {
//       targetRushState = req.body.isRushMode;
//     } else if (req.body && typeof req.body.rushMode === "boolean") {
//       targetRushState = req.body.rushMode;
//     } else {
//       targetRushState = !currentRushState;
//     }

//     // 4. Update VendorBranch atomically
//     const updatedBranch = await VendorBranch.findByIdAndUpdate(
//       branch._id,
//       { $set: { isRushMode: targetRushState } },
//       { new: true, runValidators: true },
//     ).select("isRushMode");

//     // 5. Real-time updates via Socket IO
//     const io = req.app.get("io");
//     if (io) {
//       io.to(`vendor:${vendorId}`).emit("rushModeToggled", {
//         vendorId,
//         isRushMode: updatedBranch.isRushMode,
//         message: `Rush mode is now ${updatedBranch.isRushMode ? "ENABLED" : "DISABLED"}`,
//       });

//       io.to(`vendorCatalog:${vendorId}`).emit("vendorRushModeUpdated", {
//         vendorId,
//         isRushMode: updatedBranch.isRushMode,
//       });
//     }

//     return res.status(200).json({
//       success: true,
//       message: `Rush mode successfully ${
//         updatedBranch.isRushMode ? "activated" : "deactivated"
//       }`,
//       vendor: {
//         businessName: vendor.businessName,
//         isRushMode: Boolean(updatedBranch.isRushMode),
//         isActive: vendor.isActive,
//       },
//     });
//   } catch (err) {
//     console.error("TOGGLE RUSH MODE ERROR:", err);
//     return res.status(500).json({
//       success: false,
//       message: err.message,
//     });
//   }
// };

exports.toggleRushMode = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor ID missing from authentication token",
      });
    }

    // 1. Fetch main Vendor details for metadata
    const vendor = await Vendor.findById(vendorId).select(
      "businessName isActive",
    );

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor account not found",
      });
    }

    // 2. Fetch current VendorBranch state
    let branch = await VendorBranch.findOne({ vendorId: vendorId }).select(
      "isRushMode",
    );

    if (!branch) {
      branch = await VendorBranch.findById(vendorId).select("isRushMode");
    }

    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "Vendor branch not found",
      });
    }

    // 3. Determine target status
    const currentRushState = Boolean(branch.isRushMode);

    let targetRushState;
    if (req.body && typeof req.body.isRushMode === "boolean") {
      targetRushState = req.body.isRushMode;
    } else if (req.body && typeof req.body.rushMode === "boolean") {
      targetRushState = req.body.rushMode;
    } else {
      targetRushState = !currentRushState;
    }

    // 4. Update VendorBranch atomically in MongoDB
    const updatedBranch = await VendorBranch.findByIdAndUpdate(
      branch._id,
      { $set: { isRushMode: targetRushState } },
      { new: true, runValidators: true },
    ).select("isRushMode");

    // ====================================================
    // 5. SIMPLE REAL-TIME UPDATE TO FIREBASE FIRESTORE
    // ====================================================
    try {
      const db = getFirestore(); // Uses app initialized in your existing firebase file
      await db
        .collection("vendors")
        .doc(vendorId.toString())
        .set(
          {
            isRushMode: Boolean(updatedBranch.isRushMode),
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );
    } catch (fbErr) {
      console.error("Firebase Sync Warning:", fbErr.message);
    }

    // 6. Real-time updates via Socket IO
    // const io = req.app.get("io");
    // if (io) {
    //   io.to(`vendor:${vendorId}`).emit("rushModeToggled", {
    //     vendorId,
    //     isRushMode: updatedBranch.isRushMode,
    //     message: `Rush mode is now ${
    //       updatedBranch.isRushMode ? "ENABLED" : "DISABLED"
    //     }`,
    //   });

    //   io.to(`vendorCatalog:${vendorId}`).emit("vendorRushModeUpdated", {
    //     vendorId,
    //     isRushMode: updatedBranch.isRushMode,
    //   });
    // }

    // Send Notification
    sendNotificationToVendor(req.app, {
      vendorId: vendorId,
      role: "Vendor",
      title: `Rush Mode ${
        updatedBranch.isRushMode ? "activated" : "deactivated"
      }`,
      message: `You have ${
        updatedBranch.isRushMode ? "activated" : "deactivated"
      } Rush Mode. ${
        updatedBranch.isRushMode
          ? "Rush Mode activation may affect your orders"
          : ""
      }`,
      type: "rush_mode",
    });

    return res.status(200).json({
      success: true,
      message: `Rush mode successfully ${
        updatedBranch.isRushMode ? "activated" : "deactivated"
      }`,
      vendor: {
        businessName: vendor.businessName,
        isRushMode: Boolean(updatedBranch.isRushMode),
        isActive: vendor.isActive,
      },
    });
  } catch (err) {
    console.error("TOGGLE RUSH MODE ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

exports.toggleAvailability = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor ID missing from authentication token",
      });
    }

    // 1. Fetch main Vendor details for metadata
    const vendor = await Vendor.findById(vendorId).select(
      "businessName isActive",
    );

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor account not found",
      });
    }

    // 2. Fetch current VendorBranch state (using vendorId ref or direct ID)
    let branch = await VendorBranch.findOne({ vendorId: vendorId }).select(
      "isOpen",
    );

    // Fallback: If vendorId is itself the Branch ID
    if (!branch) {
      branch = await VendorBranch.findById(vendorId).select("isOpen");
    }

    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "Vendor branch not found",
      });
    }

    // 3. Determine target status
    const currentOpenState = Boolean(branch.isOpen);

    let targetOpenState;
    if (req.body && typeof req.body.isOpen === "boolean") {
      targetOpenState = req.body.isOpen;
    } else if (req.body && typeof req.body.isOpen === "boolean") {
      targetOpenState = req.body.isOpen;
    } else {
      targetOpenState = !currentOpenState;
    }

    // 4. Update VendorBranch atomically
    const updatedBranch = await VendorBranch.findByIdAndUpdate(
      branch._id,
      { $set: { isOpen: targetOpenState } },
      { new: true, runValidators: true },
    ).select("isOpen");

    // ====================================================
    // 5. SIMPLE REAL-TIME UPDATE TO FIREBASE FIRESTORE
    // ====================================================
    try {
      const db = getFirestore(); // Uses app initialized in your existing firebase file
      await db
        .collection("vendors")
        .doc(vendorId.toString())
        .set(
          {
            isOpen: Boolean(updatedBranch.isOpen),
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );
    } catch (fbErr) {
      console.error("Firebase Sync Warning:", fbErr.message);
    }

    // 5. Real-time updates via Socket IO
    // const io = req.app.get("io");
    // if (io) {
    //   io.to(`vendor:${vendorId}`).emit("rushModeToggled", {
    //     vendorId,
    //     isOpen: updatedBranch.isOpen,
    //     message: `Vendor is now ${updatedBranch.isOpen ? "OPEN" : "CLOSED"}`,
    //   });

    //   io.to(`vendorCatalog:${vendorId}`).emit("vendorRushModeUpdated", {
    //     vendorId,
    //     isOpen: updatedBranch.isOpen,
    //   });
    // }

    // Send Notification
    sendNotification(req.app, {
      vendorId: vendorId,
      role: "Vendor",
      title: `${vendor.businessName} ${
        updatedBranch.isOpen ? "available" : "not available"
      }`,
      message: `${vendor.businessName} ${
        updatedBranch.isOpen ? "is open now" : "is close Now"
      }`,
      type: "rush_mode",
    });

    return res.status(200).json({
      success: true,
      message: `Vendor availability successfully ${
        updatedBranch.isOpen ? "activated" : "deactivated"
      }`,
      vendor: {
        vendorId: vendorId.toString(),
        businessName: vendor.businessName,
        isOpen: Boolean(updatedBranch.isOpen),
        // isActive: vendor.isActive,
      },
    });
  } catch (err) {
    console.error("TOGGLE VENDOR AVAILABILITY ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// exports.toggleAvailability = async (req, res) => {
//   try {
//     const vendorId = req.user?.id || req.user?._id;

//     if (!vendorId) {
//       return res.status(400).json({
//         success: false,
//         message: "Vendor ID missing from authentication token",
//       });
//     }

//     // 1. Fetch current status & businessName
//     const vendor = await Vendor.findById(vendorId).select("isActive isOpen businessName");

//     if (!vendor) {
//       return res.status(404).json({
//         success: false,
//         message: "Vendor account not found",
//       });
//     }

//     // 2. Toggle isActive status atomically
//     const updatedVendor = await Vendor.findByIdAndUpdate(
//       vendor._id,
//       { $set: { isOpen: !vendor.isOpen } },
//       { new: true, runValidators: true }
//     ).select("isOpen businessName");

//     return res.status(200).json({
//       success: true,
//       message: `Availability successfully ${
//         updatedVendor.isOpen ? "activated" : "deactivated"
//       }`,
//       vendor: {
//         id: updatedVendor._id,
//         businessName: updatedVendor.businessName || "",
//         isOpen: updatedVendor?.isOpen,
//       },
//     });
//   } catch (err) {
//     console.error("TOGGLE AVAILABILITY ERROR:", err);
//     return res.status(500).json({
//       success: false,
//       message: err.message,
//     });
//   }
// };

// =====================================
// GET ALL RESTAURANT BRANDS (filter, search, paginate)
// =====================================
exports.getAllVendorBrands = async (req, res) => {
  try {
    const vendors = await Vendor.find().select("businessName logo _id");

    return res.status(200).json({
      success: true,
      count: vendors.length,
      vendors,
    });
  } catch (err) {
    console.log("GET VendorS ERROR:", err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// =====================================
// GET ALL HOME CHEFS
// =====================================
exports.getAllHomeChefs = async (req, res) => {
  try {
    const { search, isOpen, status } = req.query;

    // Filter by approved status by default (or query param if provided)
    const query = {
      businessType: "homeChef",
      isBlecked: false,
    };

    // Check availability (isOpen field in schema)
    // if (isActive !== undefined) {
    //   query.isActive = isActive === "true";
    // }

    // Search by name or cuisines
    if (search) {
      query.$or = [
        { businessName: { $regex: search, $options: "i" } },
        { cuisines: { $regex: search, $options: "i" } },
      ];
    }

    const vendors = await Vendor.find(query)
      .select(
        "businessName businessDescription logo coverImage deliveryFee deliveryTime rating",
      )
      .sort({
        "rating.average": -1,
        createdAt: -1,
      });

    return res.status(200).json({
      success: true,
      count: vendors.length,
      vendors,
    });
  } catch (err) {
    console.log("GET VendorS ERROR:", err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// ========================================================
// 3. GET SINGLE CHEF DETAILS WITH PRODUCTS & DEALS
// ========================================================
exports.getHomeChefById = async (req, res) => {
  try {
    const { id } = req.params;

    const chef = await Vendor.findById(id);
    if (!chef) {
      return res.status(404).json({
        success: false,
        message: "Home Chef not found",
      });
    }

    // Fetch associated Products and Deals using your existing models
    const products = await Product.find({ vendorId: id, isAvailable: true });
    const deals = await Deal.find({ vendorId: id, isActive: true });

    return res.status(200).json({
      success: true,
      chef,
      deals,
      products,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// // =====================================
// // GET Vendors BY FAST DELIVERY TIME (for "Fast Delivery" section)
// // =====================================
// exports.getVendorByFastDeliveryTime = async (req, res) => {
//   try {
//     // 1. Fetch Restaurants (assumes deliveryTime is a Number or object)
//     const restaurant = await Restaurant.find({
//       $or: [
//         { "deliveryTime.max": { $lte: 20 } },
//         { "deliveryTime.min": { $lte: 20 } },
//       ],
//     }).select("name logo _id coverImage deliveryTime rating");

//     // 2. Fetch HomeChefs querying the nested object field (deliveryTime.max)
//     const homeChef = await HomeChef.find({
//       $or: [
//         { "deliveryTime.max": { $lte: 20 } },
//         { "deliveryTime.min": { $lte: 20 } },
//       ],
//     }).select("name logo _id coverImage deliveryTime rating");

//     const offer = {
//       type: "offer",
//       title: "Fast Delivery",
//       icon: "⚡",
//     };

//     // 3. Merge arrays
//     // const fastDeliveryRestaurants = [...restaurant, ...homeChef, offer ];
//     const fastDeliveryRestaurants = [
//       ...restaurant.map((item) => ({
//         ...item.toObject(),
//         offer: {
//           title: "Fast Delivery",
//           icon: "⚡",
//         },
//       })),

//       ...homeChef.map((item) => ({
//         ...item.toObject(),
//         offer: {
//           title: "Fast Delivery",
//           icon: "⚡",
//         },
//       })),
//     ];

//     // 4. Check if merged array is empty
//     if (fastDeliveryRestaurants.length === 0) {
//       return res.status(404).json({
//         success: false,
//         message: "No fast delivery options found",
//       });
//     }

//     return res.status(200).json({
//       success: true,
//       count: fastDeliveryRestaurants.length,
//       fastDeliveryRestaurants,
//     });
//   } catch (err) {
//     console.error("FAST DELIVERY ERROR:", err);
//     return res.status(500).json({
//       success: false,
//       message: err.message,
//     });
//   }
// };

// // =====================================
// // GET SINGLE VENDOR
// // =====================================
// exports.getVendorById = async (req, res) => {
//   try {
//     const vendor = await Vendor.findById(req.params.id).select(
//       "businessName logo businessDescription coverImage rating isActive deliveryFee deliveryTime isFreeDelivery openingHours",
//     );
//     // .populate(
//     //   "ownerId",
//     //   "name email phone",
//     // );

//     if (!vendor) {
//       return res.status(404).json({
//         success: false,
//         message: "Vendor not found",
//       });
//     }

//     return res.status(200).json({
//       success: true,
//       vendor,
//     });
//   } catch (err) {
//     return res.status(500).json({
//       success: false,
//       message: err.message,
//     });
//   }
// };

// =====================================
// GET VENDOR CATEGORIES
// =====================================
exports.getVendorCategories = async (req, res) => {
  try {
    const vendor = await Vendor.findById(req.params.id).select("categories");

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor not found",
      });
    }

    const categories = vendor.categories.map((category) => ({
      _id: category._id,
      categoryName: category.categoryName,
    }));

    return res.status(200).json({
      success: true,
      count: categories.length,
      categories,
    });
  } catch (err) {
    console.log("GET RESTAURANT CATEGORIES ERROR:", err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// ======================================================
// ACCOUNT DELETE
// ======================================================
exports.deleteAccount = async (req, res) => {
  try {
    const vendorId = req.user.id;
    // const userRole = req.user.role;

    const vendor = await Vendor.findByIdAndDelete(vendorId);

    // if (user) {
    //   if (user.fcmToken) {
    //     user.fcmToken = null;
    //   }

    //   if (userRole === "rider" && user.riderProfile) {

    //     // await RiderSessionParticipation.deleteMany({riderId: userId});
    //     user.riderProfile.isOnline = false;
    //     user.riderProfile.isBusy = false;
    //   }

    //   // Clear refresh tokens if you store them in DB/Schema
    //   if (user.refreshToken) {
    //     user.refreshToken = null;
    //   }

    //   await user.save();
    // }

    // 2. Clear HTTP-Only authentication cookie (if cookies are used)
    // res.clearCookie("token", {
    //   httpOnly: true,
    //   secure: process.env.NODE_ENV === "production",
    //   sameSite: "strict",
    // });

    // Keep the catalog consistent — a vendor's products can't exist without it
    await VendorBranch.deleteMany({ vendorId: vendor._id });
    await Product.deleteMany({ vendorId: vendor._id });
    await Deal.deleteMany({ vendorId: vendor._id });
    await Campaign.deleteMany({ vendorId: vendor._id });

    return res.status(200).json({
      success: true,
      message: `${vendor ? vendor.businessName : "Vendor"} account deleted successfully`,
      data: vendorId,
    });
  } catch (err) {
    console.error("ACCOUNT DELETE ERROR:", err);
    return res.status(500).json({
      success: false,
      message: "Server error during account deletion",
    });
  }
};
