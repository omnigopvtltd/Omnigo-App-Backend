const Campaign = require("../models/Campaign");
const VendorBranch = require("../models/VendorBranch");
const { offersForVendor } = require("../utils/offerScope");
const {
  handleImageUploads,
  uploadSingleToCloudinary,
} = require("../utils/cloudinaryUpload");

// Create Campaign
// Safe JSON Parser Helper
const parseJsonField = (val, fallback) => {
  if (val === undefined || val === null || val === "") return fallback;
  if (typeof val === "string") {
    try {
      let parsed = JSON.parse(val);
      if (typeof parsed === "string") parsed = JSON.parse(parsed);
      return parsed;
    } catch {
      return val;
    }
  }
  return val;
};

// Safe ObjectId Array Extractor
const parseObjectIdArray = (val) => {
  const parsed = parseJsonField(val, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((id) =>
      typeof id === "string"
        ? id.trim().replace(/^['"\[\]]+|['"\[\]]+$/g, "")
        : id,
    )
    .filter((id) => typeof id === "string" && id.length === 24);
};

// Centralized Image Upload Helper
const getUploadedBanner = async (req) => {
  if (typeof handleImageUploads === "function") {
    const images = await handleImageUploads(req, "campaignBanner", "campaigns");
    if (images && images.length > 0) return images[0];
  }
  if (typeof uploadSingleToCloudinary === "function") {
    const fileObj =
      req.file ||
      (req.files &&
        req.files["campaignBanner"] &&
        req.files["campaignBanner"][0]) ||
      (req.files && req.files[0]);
    if (fileObj) return await uploadSingleToCloudinary(fileObj, "campaigns");
  }
  return typeof req.body.campaignBanner === "string"
    ? req.body.campaignBanner
    : "";
};

// ================= CREATE CAMPAIGN =================
exports.createCampaign = async (req, res) => {
  try {
    const parsedVendorIds = parseObjectIdArray(req.body.vendorIds);
    const rawVendorId = req.vendor?._id || req.body.vendorId || null;
    const vendorScope =
      req.body.vendorScope ||
      (parsedVendorIds.length > 0 ? "multiple" : rawVendorId ? "single" : "all");

    const vendorId = vendorScope === "single" ? rawVendorId : null;
    const vendorIds = vendorScope === "multiple" ? parsedVendorIds : [];

    if (vendorScope === "single" && !vendorId) {
      return res.status(400).json({
        success: false,
        message: "vendorId is required when vendorScope is 'single'.",
      });
    }
    if (vendorScope === "multiple" && vendorIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one vendor must be selected when vendorScope is 'multiple'.",
      });
    }

    const { campaignName, campaignType, startDate, endDate } = req.body;

    if (
      ["bogo_deal", "combo_deal"].includes((campaignType || "").toLowerCase()) &&
      vendorScope !== "single"
    ) {
      return res.status(400).json({
        success: false,
        message: "BOGO and Combo campaigns can only be applied to a single vendor.",
      });
    }

    if (!campaignName || !campaignType || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message:
          "campaignName, campaignType, startDate, and endDate are required.",
      });
    }

    // 1. Process Image
    const bannerImage = await getUploadedBanner(req);

    // 2. Safely Parse offerDetails
    let rawOfferDetails = parseJsonField(req.body.offerDetails, {});

    // 3. Deep Sanitize itemsIncluded (Preserves variations & add-ons)
    const sanitizedItemsIncluded = Array.isArray(rawOfferDetails.itemsIncluded)
      ? rawOfferDetails.itemsIncluded.map((item) => ({
          product: item.product || item.productId || null,
          customItemName: item.customItemName || "",
          quantity: Number(item.quantity) || 1,
          allowedVariations: Array.isArray(item.allowedVariations)
            ? item.allowedVariations.map((v) => ({
                title: v.title || "",
                selectedOption: v.selectedOption || v.name || "",
                price: Number(v.price) || 0,
              }))
            : [],
          allowedAddOns: Array.isArray(item.allowedAddOns)
            ? item.allowedAddOns.map((a) => ({
                name: a.name || "",
                price: Number(a.price) || 0,
                isMandatory:
                  a.isMandatory !== undefined
                    ? String(a.isMandatory) === "true"
                    : false,
              }))
            : [],
        }))
      : [];

    let sanitizedFreeItemId = null;
    if (rawOfferDetails.freeItemId) {
      const fItem = rawOfferDetails.freeItemId;
      sanitizedFreeItemId = {
        product:
          fItem.product ||
          fItem.productId ||
          (typeof fItem === "string" ? fItem : null),
        customItemName: fItem.customItemName || "",
        quantity: Number(fItem.quantity) || 1,
        allowedVariations: Array.isArray(fItem.allowedVariations)
          ? fItem.allowedVariations.map((v) => ({
              title: v.title || "",
              selectedOption: v.selectedOption || v.name || "",
              price: Number(v.price) || 0,
            }))
          : [],
        allowedAddOns: Array.isArray(fItem.allowedAddOns)
          ? fItem.allowedAddOns.map((a) => ({
              name: a.name || "",
              price: Number(a.price) || 0,
              isMandatory:
                a.isMandatory !== undefined
                  ? String(a.isMandatory) === "true"
                  : false,
            }))
          : [],
      };
    }

    const formattedOfferDetails = {
      ...rawOfferDetails,
      itemsIncluded: sanitizedItemsIncluded,
      freeItemId: sanitizedFreeItemId,
      discountValue: Number(rawOfferDetails.discountValue) || 0,
      originalPrice: Number(rawOfferDetails.originalPrice) || 0,
      dealPrice: Number(rawOfferDetails.dealPrice) || 0,
      buyQuantity: Number(rawOfferDetails.buyQuantity) || 1,
      getQuantity: Number(rawOfferDetails.getQuantity) || 1,
      maxDeliveryDiscount: Number(rawOfferDetails.maxDeliveryDiscount) || 0,
    };

    // Sanitize applicableProducts array if passed in root body
    const rawAppProducts = parseJsonField(req.body.applicableProducts, []);
    const sanitizedApplicableProducts = Array.isArray(rawAppProducts)
      ? rawAppProducts.map((item) => ({
          product: item.product || item.productId || item,
          customItemName: item.customItemName || "",
          quantity: Number(item.quantity) || 1,
          allowedVariations: Array.isArray(item.allowedVariations)
            ? item.allowedVariations.map((v) => ({
                title: v.title || "",
                selectedOption: v.selectedOption || v.name || "",
                price: Number(v.price) || 0,
              }))
            : [],
          allowedAddOns: Array.isArray(item.allowedAddOns)
            ? item.allowedAddOns.map((a) => ({
                name: a.name || "",
                price: Number(a.price) || 0,
                isMandatory:
                  a.isMandatory !== undefined
                    ? String(a.isMandatory) === "true"
                    : false,
              }))
            : [],
        }))
      : [];

    // 4. Format Body Data
    const campaignData = {
      ...req.body,
      vendorScope,
      vendorId,
      vendorIds,
      branchId: req.body.branchId || null,
      campaignType: campaignType.toLowerCase(),
      campaignBanner: bannerImage || req.body.campaignBanner || "",
      placement: req.body.placement || "home_banner",
      offerDetails: formattedOfferDetails,
      applicableCategories: parseObjectIdArray(req.body.applicableCategories),
      applicableCategoryNames: Array.isArray(req.body.applicableCategoryNames)
        ? req.body.applicableCategoryNames.map((s) => String(s).trim()).filter(Boolean)
        : parseJsonField(req.body.applicableCategoryNames, []),
      applicableProducts: sanitizedApplicableProducts,
      eligibleCustomers:
        typeof req.body.eligibleCustomers === "string" &&
        !req.body.eligibleCustomers.startsWith("[")
          ? req.body.eligibleCustomers
          : parseJsonField(req.body.eligibleCustomers, "all"),
      minOrderAmount: Number(req.body.minOrderAmount) || 0,
      maxDiscountAmount: Number(req.body.maxDiscountAmount) || 0,
      usageLimit: req.body.usageLimit ? Number(req.body.usageLimit) : null,
      perCustomerLimit: req.body.perCustomerLimit
        ? Number(req.body.perCustomerLimit)
        : null,
      isActive:
        req.body.isActive !== undefined
          ? String(req.body.isActive) === "true"
          : true,
    };

    const campaign = await Campaign.create(campaignData);

    return res.status(201).json({
      success: true,
      message: "Campaign created successfully",
      campaign,
    });
  } catch (err) {
    console.error("CREATE CAMPAIGN ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ================= UPDATE CAMPAIGN =================
exports.updateCampaign = async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) {
      return res
        .status(404)
        .json({ success: false, message: "Campaign not found" });
    }

    // 1. Banner Image Update
    const bannerImage = await getUploadedBanner(req);
    if (bannerImage) campaign.campaignBanner = bannerImage;

    // 2. Complex & JSON Fields (With itemsIncluded & variations/addOns support)
    if (req.body.offerDetails !== undefined) {
      const incomingOfferDetails = parseJsonField(
        req.body.offerDetails,
        campaign.offerDetails || {},
      );

      const updatedOfferDetails = {
        ...(campaign.offerDetails ? campaign.offerDetails.toObject() : {}),
        ...incomingOfferDetails,
      };

      if (incomingOfferDetails.itemsIncluded !== undefined) {
        const rawItems = Array.isArray(incomingOfferDetails.itemsIncluded)
          ? incomingOfferDetails.itemsIncluded
          : [];

        updatedOfferDetails.itemsIncluded = rawItems.map((item) => ({
          product: item.product || item.productId || null,
          customItemName: item.customItemName || "",
          quantity: Number(item.quantity) || 1,
          allowedVariations: Array.isArray(item.allowedVariations)
            ? item.allowedVariations.map((v) => ({
                title: v.title || "",
                selectedOption: v.selectedOption || v.name || "",
                price: Number(v.price) || 0,
              }))
            : [],
          allowedAddOns: Array.isArray(item.allowedAddOns)
            ? item.allowedAddOns.map((a) => ({
                name: a.name || "",
                price: Number(a.price) || 0,
                isMandatory:
                  a.isMandatory !== undefined
                    ? String(a.isMandatory) === "true"
                    : false,
              }))
            : [],
        }));
      }

      // Sanitize freeItemId
      if (incomingOfferDetails.freeItemId !== undefined) {
        const fItem = incomingOfferDetails.freeItemId;
        if (fItem && typeof fItem === "object") {
          updatedOfferDetails.freeItemId = {
            product: fItem.product || fItem.productId || null,
            customItemName: fItem.customItemName || "",
            quantity: Number(fItem.quantity) || 1,
            allowedVariations: Array.isArray(fItem.allowedVariations)
              ? fItem.allowedVariations.map((v) => ({
                  title: v.title || "",
                  selectedOption: v.selectedOption || v.name || "",
                  price: Number(v.price) || 0,
                }))
              : [],
            allowedAddOns: Array.isArray(fItem.allowedAddOns)
              ? fItem.allowedAddOns.map((a) => ({
                  name: a.name || "",
                  price: Number(a.price) || 0,
                  isMandatory:
                    a.isMandatory !== undefined
                      ? String(a.isMandatory) === "true"
                      : false,
                }))
              : [],
          };
        } else {
          updatedOfferDetails.freeItemId = fItem || null;
        }
      }

      if (incomingOfferDetails.discountValue !== undefined)
        updatedOfferDetails.discountValue =
          Number(incomingOfferDetails.discountValue) || 0;
      if (incomingOfferDetails.originalPrice !== undefined)
        updatedOfferDetails.originalPrice =
          Number(incomingOfferDetails.originalPrice) || 0;
      if (incomingOfferDetails.dealPrice !== undefined)
        updatedOfferDetails.dealPrice =
          Number(incomingOfferDetails.dealPrice) || 0;

      campaign.offerDetails = updatedOfferDetails;
      campaign.markModified("offerDetails");
    }

    if (req.body.applicableCategories !== undefined) {
      campaign.applicableCategories = parseJsonField(
        req.body.applicableCategories,
      );
    }
    // if (req.body.applicableProducts !== undefined) {
    //   campaign.applicableProducts = parseObjectIdArray(
    //     req.body.applicableProducts,
    //   );
    // }
    // 2. Update applicableProducts
    if (req.body.applicableProducts !== undefined) {
      const parsedProducts = parseJsonField(req.body.applicableProducts, []);
      campaign.applicableProducts = Array.isArray(parsedProducts)
        ? parsedProducts.map((item) => ({
            product: item.product || item.productId || item,
            customItemName: item.customItemName || "",
            quantity: Number(item.quantity) || 1,
            allowedVariations: Array.isArray(item.allowedVariations)
              ? item.allowedVariations.map((v) => ({
                  title: v.title || "",
                  selectedOption: v.selectedOption || v.name || "",
                  price: Number(v.price) || 0,
                }))
              : [],
            allowedAddOns: Array.isArray(item.allowedAddOns)
              ? item.allowedAddOns.map((a) => ({
                  name: a.name || "",
                  price: Number(a.price) || 0,
                  isMandatory:
                    a.isMandatory !== undefined
                      ? String(a.isMandatory) === "true"
                      : false,
                }))
              : [],
          }))
        : [];
    }
    if (req.body.applicableCategoryNames !== undefined) {
      const parsedCatNames = parseJsonField(req.body.applicableCategoryNames, []);
      campaign.applicableCategoryNames = Array.isArray(parsedCatNames)
        ? parsedCatNames.map((s) => String(s).trim()).filter(Boolean)
        : [];
    }

    if (req.body.eligibleCustomers !== undefined) {
      campaign.eligibleCustomers =
        typeof req.body.eligibleCustomers === "string" &&
        !req.body.eligibleCustomers.startsWith("[")
          ? req.body.eligibleCustomers
          : parseJsonField(
              req.body.eligibleCustomers,
              campaign.eligibleCustomers,
            );
    }

    // 3. Primitive & Vendor Scope Fields Update
    if (req.body.vendorScope !== undefined) {
      campaign.vendorScope = req.body.vendorScope;
    }
    if (campaign.vendorScope === "all") {
      campaign.vendorId = null;
      campaign.vendorIds = [];
    } else if (campaign.vendorScope === "multiple") {
      campaign.vendorId = null;
      if (req.body.vendorIds !== undefined) {
        campaign.vendorIds = parseObjectIdArray(req.body.vendorIds);
      }
    } else {
      campaign.vendorIds = [];
      if (req.body.vendorId !== undefined) {
        campaign.vendorId = req.body.vendorId || null;
      }
    }

    const fields = [
      "campaignName",
      "campaignType",
      "branchId",
      "description",
      "appliesTo",
      "placement",
      "startDate",
      "endDate",
      "startTime",
      "endTime",
    ];

    fields.forEach((f) => {
      if (req.body[f] !== undefined) campaign[f] = req.body[f];
    });

    if (req.body.minOrderAmount !== undefined)
      campaign.minOrderAmount = Number(req.body.minOrderAmount) || 0;
    if (req.body.maxDiscountAmount !== undefined)
      campaign.maxDiscountAmount = Number(req.body.maxDiscountAmount) || 0;
    if (req.body.usageLimit !== undefined)
      campaign.usageLimit = req.body.usageLimit
        ? Number(req.body.usageLimit)
        : null;
    if (req.body.perCustomerLimit !== undefined)
      campaign.perCustomerLimit = req.body.perCustomerLimit
        ? Number(req.body.perCustomerLimit)
        : null;
    if (req.body.isActive !== undefined) {
      if(req.body.startDate && req.body.endDate) {
        console.log("Checking campaign active status based on dates and times...", req.body.startDate, req.body.endDate, req.body.startTime, req.body.endTime);
        const now = new Date();
        const startDate = new Date(req.body.startDate);
        const endDate = new Date(req.body.endDate);
        const startTime = req.body.startTime ? new Date(`1970-01-01T${req.body.startTime}Z`) : null;
        const endTime = req.body.endTime ? new Date(`1970-01-01T${req.body.endTime}Z`) : null;
        if (startDate <= now && now <= endDate) {
          if (startTime && endTime) {
            console.log("Campaign is within the active time range.");
            campaign.isActive = String(req.body.isActive) === "true";
          }
          else {
            console.log("Campaign is not within the active time range.");
            campaign.isActive = false;
          }
        }

        else {
          console.log("Campaign is not within the active date range.");
          campaign.isActive = false;
        }
      }
    }

    await campaign.save();

    return res.status(200).json({
      success: true,
      message: "Campaign updated successfully",
      campaign,
    });
  } catch (err) {
    console.error("UPDATE CAMPAIGN ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Get All Campaigns (With Search, Filtering & Pagination)
exports.getAllCampaigns = async (req, res) => {
  try {
    const {
      search,
      isActive,
      campaignType,
      branchId,
      includeExpired,
      category,
      page = 1,
      limit = 20,
    } = req.query;

    const query = {};
    const now = new Date();

    // 1. Filter out expired deals by default (unless includeExpired=true is passed)
    if (includeExpired !== "true") {
      query.endDate = { $gte: now };
    }

    if (search) {
      query.$or = [
        { campaignName: new RegExp(search, "i") },
        { "offerDetails.dealTitle": new RegExp(search, "i") },
      ];
    }

    if (isActive !== undefined) query.isActive = isActive === "true";
    if (campaignType && campaignType !== "all")
      query.campaignType = campaignType;
    if (branchId) query.branchId = branchId;

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.max(parseInt(limit, 10) || 20, 1);
    const skip = (pageNum - 1) * limitNum;

    const [campaigns, total] = await Promise.all([
      Campaign.find(query)
        .populate("vendorId", "businessName logo rating package")
        .populate("vendorIds", "businessName logo rating package")
        .populate(
          "branchId",
          "branchName address area city phone isOpen isActive",
        ) // <--- Properly populate Branch details here
        .populate("offerDetails.freeItemId", "name price image")
        .populate("offerDetails.comboItems", "name price image")
        .populate("applicableCategories", "name")
        .populate("applicableProducts", "name price image")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(), // Modifiable JS Objects for safe manipulation
      Campaign.countDocuments(query),
    ]);

    // OPTIONAL: Fetch all branches for the unique vendors present in these campaigns
    const vendorIds = [
      ...new Set(
        campaigns.map((c) => c.vendorId?._id || c.vendorId).filter(Boolean),
      ),
    ];
    const vendorBranches = await VendorBranch.find({
      vendorId: { $in: vendorIds },
    }).lean();

    return res.status(200).json({
      success: true,
      count: campaigns.length,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum) || 1,
      campaigns,
      vendorBranches, // Passed as a clean separate top-level key instead of array corrupting push
    });
  } catch (err) {
    console.error("GET CAMPAIGNS ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Get Campaigns By Vendor (With Search, Filtering & Pagination)
exports.getCampaignsByVendor = async (req, res) => {
  try {
    let vendorId;

    if (req.params?.vendorId) {
      vendorId = req.params?.vendorId;
    } else {
      vendorId = req.user?.id || req.user?._id || req.params?.vendorId;
    }

    if (!vendorId) {
      return res.status(400).json({
        success: false,
        message: "Vendor ID is required",
      });
    }

    const {
      search,
      isActive,
      campaignType,
      branchId,
      page = 1,
      limit = 20,
    } = req.query;

    // 1. Build Single Unified Filter Query Object
    const filter = { ...offersForVendor(vendorId) };

    if (search) {
      filter.$or = [
        { campaignName: new RegExp(search, "i") },
        { "offerDetails.dealTitle": new RegExp(search, "i") },
      ];
    }

    if (isActive !== undefined) filter.isActive = isActive === "true";
    if (campaignType && campaignType !== "all") {
      filter.campaignType = campaignType;
    }
    if (branchId) filter.branchId = branchId;

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.max(parseInt(limit, 10) || 20, 1);
    const skip = (pageNum - 1) * limitNum;

    // 2. Fetch Filtered Campaigns & Accurate Total Count
    const [campaigns, total] = await Promise.all([
      Campaign.find(filter) // <--- Correct filter pass query
        .populate("vendorId", "businessName logo rating package")
        .populate(
          "branchId",
          "branchName address area city phone isOpen isActive",
        )
        .populate("offerDetails.freeItemId", "name price image")
        .populate("offerDetails.comboItems", "name price image")
        .populate("applicableCategories", "name")
        .populate("applicableProducts", "name price image")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Campaign.countDocuments(filter), // <--- Correct total count for pagination
    ]);

    // 3. Fetch Vendor Branches
    const vendorBranches = await VendorBranch.find({ vendorId }).lean();

    return res.status(200).json({
      success: true,
      count: campaigns.length,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum) || 1,
      campaigns,
      vendorBranches,
    });
  } catch (err) {
    console.error("GET CAMPAIGNS ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Get Single Campaign by ID
exports.getCampaignById = async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id)
      .populate("vendorId", "businessName logo rating")
      .populate(
        "branchId",
        "branchName address area city phone isOpen isActive",
      )
      .populate("offerDetails.freeItemId")
      .populate("offerDetails.comboItems")
      .populate("applicableCategories")
      .populate("applicableProducts");

    if (!campaign) {
      return res
        .status(404)
        .json({ success: false, message: "Campaign not found" });
    }

    return res.status(200).json({ success: true, campaign });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Update Campaign
// exports.updateCampaign = async (req, res) => {
//   try {
//     const campaign = await Campaign.findById(req.params.id);
//     if (!campaign) {
//       return res
//         .status(404)
//         .json({ success: false, message: "Campaign not found" });
//     }

//     const updateFields = [
//       "campaignName",
//       "campaignType",
//       "branchId",
//       "description",
//       "offerDetails",
//       "appliesTo",
//       "applicableCategories",
//       "applicableProducts",
//       "startDate",
//       "endDate",
//       "startTime",
//       "endTime",
//       "minOrderAmount",
//       "maxDiscountAmount",
//       "usageLimit",
//       "perCustomerLimit",
//       "eligibleCustomers",
//       "campaignBanner",
//       "isActive",
//     ];

//     // const uploadedImages = await uploadSingleToCloudinary(
//     //   req,
//     //   "campaignBanner",
//     //   "campaign",
//     // );

//     // // Agar nayi images upload hue hain ya pass hue hain toh replace karein, warna previous images retain karein
//     // if (uploadedImages && uploadedImages.length > 0) {
//     //   campaign.campaignBanner = uploadedImages[0];
//     // }

//     // 2. Safe Banner Image Upload
//     let campaignBanner = "";

//     // Agar helper function handleImageUploads available ho:
//     if (typeof handleImageUploads === "function") {
//       const uploadedImages = await handleImageUploads(req, "campaignBanner", "campaigns");
//       if (uploadedImages && uploadedImages.length > 0) {
//         campaignBanner = uploadedImages[0];
//       }
//     } else if (typeof uploadSingleToCloudinary === "function") {
//       // Fallback check: Extract exact file object instead of req.file directory path
//       const fileObj =
//         req.file ||
//         (req.files && req.files["campaignBanner"] && req.files["campaignBanner"][0]) ||
//         (req.files && req.files[0]);

//       if (fileObj) {
//         campaignBanner = await uploadSingleToCloudinary(fileObj, "campaigns");
//       } else if (typeof req.body.campaignBanner === "string") {
//         campaignBanner = req.body.campaignBanner;
//       }
//     }

//     updateFields.forEach((field) => {
//       if (req.body[field] !== undefined) {
//         campaign[field] = req.body[field];
//       }
//     });

//     await campaign.save();

//     return res.status(200).json({
//       success: true,
//       message: "Campaign updated successfully",
//       campaign,
//     });
//   } catch (err) {
//     console.error("UPDATE CAMPAIGN ERROR:", err);
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

// Delete Campaign
exports.deleteCampaign = async (req, res) => {
  try {
    const campaign = await Campaign.findByIdAndDelete(req.params.id);
    if (!campaign) {
      return res
        .status(404)
        .json({ success: false, message: "Campaign not found" });
    }

    return res
      .status(200)
      .json({ success: true, message: "Campaign deleted successfully" });
  } catch (err) {
    console.error("DELETE CAMPAIGN ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =======================================================
// GET CAMPAIGN FORM CONFIGURATION (DYNAMIC FIELDS & DUMMY VALUES)
// =======================================================
exports.getCampaignFormConfig = async (req, res) => {
  try {
    const { campaignType } = req.query;

    // Default basic form layout config
    const formConfig = {
      campaignType: campaignType || "discount_deal",
      sections: [
        {
          sectionId: "basic_info",
          sectionTitle: "1. Campaign Information",
          fields: [
            {
              name: "campaignName",
              label: "Campaign Name",
              type: "text",
              required: true,
              placeholder: "e.g. Ramadan Special / Summer Sale",
              defaultValue: "Ramadan Flash Deal",
            },
            {
              name: "branchId",
              label: "Branch",
              type: "select",
              required: false,
              placeholder: "Select branch",
              options: [], // Frontend fetch karke branches list inject kar sakta hai
            },
            {
              name: "description",
              label: "Description",
              type: "textarea",
              required: false,
              placeholder: "Describe your offer...",
              defaultValue:
                "Get huge discounts on your favorite meals for a limited time!",
            },
          ],
        },
      ],
    };

    // Dynamic offer fields based on selected campaign type
    let offerFields = [];

    switch (campaignType?.toLowerCase()) {
      case "flash_deal":
        offerFields = [
          {
            name: "offerDetails.discountType",
            label: "Discount Type",
            type: "radio",
            required: true,
            options: [
              { label: "Percentage (%)", value: "percentage" },
              { label: "Fixed Amount (Rs.)", value: "fixed_amount" },
            ],
            defaultValue: "percentage",
          },
          {
            name: "offerDetails.discountValue",
            label: "Discount Value",
            type: "number",
            required: true,
            placeholder: "e.g. 50",
            defaultValue: 50,
          },
          {
            name: "minOrderAmount",
            label: "Minimum Order Amount (Rs.)",
            type: "number",
            required: false,
            placeholder: "e.g. 1000",
            defaultValue: 1000,
          },
          {
            name: "maxDiscountAmount",
            label: "Maximum Discount (Rs.)",
            type: "number",
            required: false,
            placeholder: "e.g. 500",
            defaultValue: 500,
          },
        ];
        break;

      case "discount_deal":
        offerFields = [
          {
            name: "offerDetails.discountType",
            label: "Discount Type",
            type: "radio",
            required: true,
            options: [
              { label: "Percentage (%)", value: "percentage" },
              { label: "Fixed Amount (Rs.)", value: "fixed_amount" },
            ],
            defaultValue: "percentage",
          },
          {
            name: "offerDetails.discountValue",
            label: "Discount Value",
            type: "number",
            required: true,
            placeholder: "e.g. 20",
            defaultValue: 20,
          },
          {
            name: "minOrderAmount",
            label: "Minimum Order Amount (Rs.)",
            type: "number",
            required: false,
            placeholder: "e.g. 1000",
            defaultValue: 1000,
          },
          {
            name: "maxDiscountAmount",
            label: "Maximum Discount (Rs.)",
            type: "number",
            required: false,
            placeholder: "e.g. 500",
            defaultValue: 500,
          },
        ];
        break;

      case "bogo_deal":
        offerFields = [
          {
            name: "offerDetails.buyQuantity",
            label: "Customer Buys Quantity",
            type: "number",
            required: true,
            placeholder: "1",
            defaultValue: 1,
          },
          {
            name: "offerDetails.getQuantity",
            label: "Customer Gets Quantity",
            type: "number",
            required: true,
            placeholder: "1",
            defaultValue: 1,
          },
          {
            name: "offerDetails.freeItemId",
            label: "Free Item Select",
            type: "select_product",
            required: true,
            placeholder: "Select item (e.g. Small Fries)",
            defaultValue: null,
          },
        ];
        break;

      case "combo_deal":
        offerFields = [
          {
            name: "offerDetails.comboName",
            label: "Combo Name",
            type: "text",
            required: true,
            placeholder: "e.g. Family Feast Combo",
            defaultValue: "Family Deal 1",
          },
          {
            name: "offerDetails.comboItems",
            label: "Select Items Included",
            type: "multi_select_products",
            required: true,
            placeholder: "Select burgers, drinks, sides...",
            defaultValue: [],
          },
          {
            name: "offerDetails.originalPrice",
            label: "Original Price (Rs.)",
            type: "number",
            required: true,
            placeholder: "900",
            defaultValue: 900,
          },
          {
            name: "offerDetails.dealPrice",
            label: "Deal Price (Rs.)",
            type: "number",
            required: true,
            placeholder: "699",
            defaultValue: 699,
          },
        ];
        break;

      case "free_delivery":
        offerFields = [
          {
            name: "minOrderAmount",
            label: "Minimum Order Amount (Rs.)",
            type: "number",
            required: true,
            placeholder: "500",
            defaultValue: 500,
          },
          {
            name: "offerDetails.maxDeliveryDiscount",
            label: "Maximum Delivery Discount (Rs.)",
            type: "number",
            required: false,
            placeholder: "150",
            defaultValue: 150,
          },
        ];
        break;

      case "payment_card_deal":
        offerFields = [
          {
            name: "offerDetails.dealTitle",
            label: "Offer Title",
            type: "text",
            required: true,
            placeholder: "Get 30% OFF with Easypaisa Card",
            defaultValue: "Get 30% OFF with Easypaisa Card",
          },
          {
            name: "offerDetails.paymentMethod",
            label: "Payment Method",
            type: "select",
            required: true,
            options: [
              { label: "Easypaisa", value: "easypaisa" },
              { label: "JazzCash", value: "jazzcash" },
              { label: "Bank Card", value: "bank_card" },
              { label: "Credit Card", value: "credit_card" },
              { label: "Debit Card", value: "debit_card" },
              { label: "Custom", value: "custom" },
            ],
            defaultValue: "easypaisa",
          },
          {
            name: "offerDetails.discountType",
            label: "Discount Type",
            type: "radio",
            required: true,
            options: [
              { label: "Percentage (%)", value: "percentage" },
              { label: "Fixed Amount (Rs.)", value: "fixed_amount" },
            ],
            defaultValue: "percentage",
          },
          {
            name: "offerDetails.discountValue",
            label: "Discount Value",
            type: "number",
            required: true,
            placeholder: "30",
            defaultValue: 30,
          },
          {
            name: "minOrderAmount",
            label: "Minimum Order Amount (Rs.)",
            type: "number",
            required: false,
            placeholder: "1000",
            defaultValue: 1000,
          },
        ];
        break;

      case "custom_deal":
      default:
        offerFields = [
          {
            name: "offerDetails.dealTitle",
            label: "Deal Title",
            type: "text",
            required: true,
            placeholder: "e.g. Special Weekend Deal",
            defaultValue: "Weekend Special Offer",
          },
          {
            name: "offerDetails.offerType",
            label: "Offer Type",
            type: "select",
            required: true,
            options: [
              { label: "Percentage Discount", value: "percentage_discount" },
              { label: "Fixed Discount", value: "fixed_discount" },
              { label: "Special Price", value: "special_price" },
              { label: "Buy X Get Y", value: "buy_x_get_y" },
              { label: "Free Item", value: "free_item" },
              { label: "Free Delivery", value: "free_delivery" },
              {
                label: "Payment Method Discount",
                value: "payment_method_discount",
              },
              { label: "Other", value: "other" },
            ],
            defaultValue: "percentage_discount",
          },
          {
            name: "offerDetails.discountValue",
            label: "Discount / Value",
            type: "number",
            required: false,
            placeholder: "30",
            defaultValue: 30,
          },
          {
            name: "minOrderAmount",
            label: "Minimum Order Amount (Rs.)",
            type: "number",
            required: false,
            placeholder: "1000",
            defaultValue: 1000,
          },
        ];
        break;
    }

    // Append dynamic Offer Details Section
    formConfig.sections.push({
      sectionId: "offer_details",
      sectionTitle: "2. Offer Details",
      fields: offerFields,
    });

    // Append Scope / Applies On Section
    formConfig.sections.push({
      sectionId: "applies_on",
      sectionTitle: "3. Applies On",
      fields: [
        {
          name: "appliesTo",
          label: "Apply Campaign To",
          type: "segmented_control",
          required: true,
          options: [
            { label: "All Items", value: "all_items" },
            { label: "Category", value: "category" },
            { label: "Specific Items", value: "specific_items" },
          ],
          defaultValue: "all_items",
        },
      ],
    });

    // Append Schedule & Banner Sections
    formConfig.sections.push(
      {
        sectionId: "schedule",
        sectionTitle: "4. Campaign Schedule",
        fields: [
          {
            name: "startDate",
            label: "Start Date",
            type: "date",
            required: true,
            defaultValue: new Date().toISOString().split("T")[0],
          },
          {
            name: "endDate",
            label: "End Date",
            type: "date",
            required: true,
            defaultValue: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
              .toISOString()
              .split("T")[0],
          },
          {
            name: "startTime",
            label: "Start Time",
            type: "time",
            required: false,
            defaultValue: "10:00",
          },
          {
            name: "endTime",
            label: "End Time",
            type: "time",
            required: false,
            defaultValue: "23:59",
          },
        ],
      },
      {
        sectionId: "banner",
        sectionTitle: "5. Campaign Banner",
        fields: [
          {
            name: "campaignBanner",
            label: "Campaign Banner Image",
            type: "file",
            required: false,
            recommendedSize: "1200 x 400 px",
          },
        ],
      },
    );

    return res.status(200).json({
      success: true,
      config: formConfig,
    });
  } catch (err) {
    console.error("GET CAMPAIGN CONFIG ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.toggleCampaignAvailability = async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) {
      return res
        .status(404)
        .json({ success: false, message: "Campaign not found" });
    }

    campaign.isActive = !campaign.isActive;
    await campaign.save();

    return res.status(200).json({
      success: true,
      message: `Campaign ${campaign.isActive ? "activated" : "deactivated"} successfully`,
      isActive: campaign.isActive,
    });
  } catch (err) {
    console.error("TOGGLE CAMPAIGN AVAILABILITY ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};
