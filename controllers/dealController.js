// const Deal = require("../models/Deal");
// const Product = require("../models/Product");
// const Restaurant = require("../models/Restaurant");
// const User = require("../models/User");

// // =====================================
// // GET ACTIVE DEALS (PUBLIC / APP)
// // =====================================
// exports.getDeals = async (req, res) => {
//   try {
//     const deals = await Deal.find({
//       isActive: true,
//       $or: [
//         { validUntil: { $exists: false } },
//         { validUntil: { $gte: new Date() } },
//       ],
//     })
//       .populate("restaurantId", "name logo location")
//       .select("title bannerImage restaurantId")
//       .sort({ isFeatured: -1, createdAt: -1 });

//     const restaurants = await Restaurant.find({
//       _id: { $in: deals.map((d) => d.restaurantId) },
//     }).select("name logo");

//     const allDeals = [...deals, ...restaurants];

//     return res.status(200).json({
//       success: true,
//       count: deals.length,
//       data: allDeals,
//     });
//   } catch (err) {
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

// // =====================================
// // GET ACTIVE DEALS By Id (PUBLIC / APP)
// // =====================================
// exports.getDealsById = async (req, res) => {
//   try {
//     const { id } = req.params;

//     const deals = await Deal.find({
//       _id: id,
//       isActive: true,
//     })
//       // .populate("restaurantId", "name logo location")
//       // .select("title bannerImage restaurantId")
//       // .sort({ isFeatured: -1, createdAt: -1 });

//     const restaurants = await Restaurant.find({
//       _id: { $in: deals.map((d) => d.restaurantId) },
//     }).select("name logo");

//     const allDeals = [...deals, ...restaurants];

//     return res.status(200).json({
//       success: true,
//       count: deals.length,
//       data: allDeals,
//     });
//   } catch (err) {
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

// // =====================================
// // GET DEALS DETAILS
// // =====================================
// exports.getDealDetails = async (req, res) => {
//   try {
//     const { id } = req.params;

//     const deal = await Deal.findOne({
//       _id: id,
//       isActive: true,
//     })
//       .select(
//         "title description image bannerImage items originalPrice discountPrice dealType tag validFrom validUntil"
//       )
//       .populate("restaurantId", "name logo location")
//       .lean();

//     if (!deal) {
//       return res.status(404).json({
//         success: false,
//         message: "Deal not found or inactive",
//       });
//     }

//     // 1. Format deal products & calculate item total sum
//     let calculatedItemsTotal = 0;

//     const formattedProducts = deal.items.map((item) => {
//       const price = Number(item.price) || 0;
//       const quantity = Number(item.quantity) || 1;
//       const total = price * quantity;

//       calculatedItemsTotal += total;

//       return {
//         productId: item.productId,
//         name: item.name,
//         image: item.image,
//         category: item.category,
//         price,
//         quantity,
//         total,
//       };
//     });

//     // 2. Compute original, deal, and saved amounts
//     const originalPrice = Number(deal.originalPrice) || calculatedItemsTotal;
//     const discountPrice = Number(deal.discountPrice) || 0;
//     const amountSaved = Math.max(0, originalPrice - discountPrice);

//     return res.status(200).json({
//       success: true,
//       data: {
//         _id: deal._id,
//         title: deal.title,
//         description: deal.description,
//         image: deal.image,
//         bannerImage: deal.bannerImage,
//         restaurant: deal.restaurantId,
//         dealType: deal.dealType,
//         tag: deal.tag,
//         pricing: {
//           originalPrice,       // Total original price before discount
//           discountPrice,       // Deal final price
//           amountSaved,         // Price saved after discount
//           itemsSubtotal: calculatedItemsTotal, // Sum of all items inside deal
//         },
//         products: formattedProducts, // Array of products inside this deal
//         validFrom: deal.validFrom,
//         validUntil: deal.validUntil,
//       },
//     });
//   } catch (err) {
//     return res.status(500).json({
//       success: false,
//       message: err.message,
//     });
//   }
// };

// // =====================================
// // GET DEALS By Restaurant ID (PUBLIC / APP)
// // =====================================
// exports.getDealsByRestaurantId = async (req, res) => {
//   try {
//     const { restaurantId } = req.params;

//     const deals = await Deal.find({
//       isActive: true,
//       restaurantId,
//     })
//     .select("title image restaurantId originalPrice dealType")
//       // .populate("restaurantId", "name logo location")
//       .sort({ isFeatured: -1, createdAt: -1 });

//     return res.status(200).json({
//       success: true,
//       count: deals.length,
//       data: deals,
//     });
//   } catch (err) {
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };
// // =====================================
// // GET DAILY DEALS By Restaurant ID (PUBLIC / APP)
// // =====================================
// exports.getDailyDeals = async (req, res) => {
//   try {
//     const { type } = req.query; // e.g., "daily-deal"

//     let requestedType;
//     if (type === "daily-deal") {
//       requestedType = "Daily Deal";
//     }

//     const deals = await Deal.find({
//       isActive: true,
//       dealType: requestedType,
//     })
//       .select(
//         "title description image restaurantId originalPrice discountPrice dealType",
//       )
//       .populate("restaurantId", "name logo rating deliveryFee deliveryTime")
//       .sort({ isFeatured: -1, createdAt: -1 });

//     return res.status(200).json({
//       success: true,
//       count: deals.length,
//       data: deals,
//     });
//   } catch (err) {
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

// // =====================================
// // CREATE DEAL (ADMIN) + SOCKET BROADCAST
// // =====================================
// exports.createDeal = async (req, res) => {
//   try {
//     const {
//       title,
//       description,
//       image,
//       bannerImage,
//       restaurantId,
//       items, // 1. Destructured items array
//       originalPrice,
//       discountPrice,
//       dealType,
//       tag,
//       isFeatured,
//       validUntil,
//     } = req.body;

//     // 2. Verify restaurant exists
//     const restaurant = await Restaurant.findById(restaurantId);
//     if (!restaurant) {
//       return res.status(404).json({
//         success: false,
//         message: "Restaurant not found",
//       });
//     }

//     // 3. Process & validate items array
//     let formattedItems = [];
//     let calculatedItemsTotal = 0;

//     if (Array.isArray(items) && items.length > 0) {
//       for (const item of items) {
//         // Fetch product from DB to auto-populate missing fields if needed
//         const product = await Product.findById(item.productId);

//         const price = Number(item.price || product?.price || 0);
//         const quantity = Number(item.quantity || 1);
//         const total = price * quantity;

//         calculatedItemsTotal += total;

//         formattedItems.push({
//           productId: item.productId,
//           name: item.name || product?.name || "",
//           image: item.image || product?.image || "",
//           category: item.category || product?.category || "",
//           price,
//           quantity,
//           total,
//         });
//       }
//     }

//     // Fallback to calculated total if originalPrice is not explicitly sent
//     const finalOriginalPrice = Number(originalPrice) || calculatedItemsTotal;

//     // 4. Create new deal with items
//     const newDeal = await Deal.create({
//       title,
//       description,
//       image,
//       bannerImage,
//       restaurantId,
//       items: formattedItems,
//       originalPrice: finalOriginalPrice,
//       discountPrice: Number(discountPrice) || 0,
//       dealType,
//       tag,
//       isFeatured,
//       validUntil,
//     });

//     const populatedDeal = await Deal.findById(newDeal._id).populate(
//       "restaurantId",
//       "name logo location"
//     );

//     // ========================================================
//     // REAL-TIME SOCKET BROADCAST
//     // ========================================================
//     const io = req.app.get("io");
//     if (io) {
//       io.emit("newDealPublished", {
//         message: "New deal available in your town!",
//         deal: populatedDeal,
//       });
//     }

//     // ========================================================
//     // FCM PUSH NOTIFICATIONS TO ALL ACTIVE USERS
//     // ========================================================
//     try {
//       const usersWithToken = await User.find({
//         role: "user",
//         fcmToken: { $exists: true, $ne: null },
//       }).select("fcmToken");

//       // Fixed: restaurant variable now correctly matches restaurant.name
//       const notificationTitle = `🔥 Deal Alert: ${restaurant.name}!`;
//       const notificationBody = title
//         ? `${title} for only Rs. ${discountPrice}!`
//         : `Check out today's special deal in your town!`;

//       usersWithToken.forEach((u) => {
//         if (u.fcmToken) {
//           sendNotification(u.fcmToken, notificationTitle, notificationBody, {
//             type: "new_deal",
//             dealId: populatedDeal._id.toString(),
//             restaurantId: restaurant._id.toString(),
//             bannerImage: populatedDeal.bannerImage || "",
//           }).catch((fcmErr) =>
//             console.error(`FCM error for token ${u.fcmToken}:`, fcmErr.message)
//           );
//         }
//       });
//     } catch (notifErr) {
//       console.error(
//         "DEAL NOTIFICATION ERROR (Non-blocking):",
//         notifErr.message
//       );
//     }

//     return res.status(201).json({
//       success: true,
//       message: "Deal created successfully and broadcasted",
//       deal: populatedDeal,
//     });
//   } catch (err) {
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

// // =====================================
// // TOGGLE DEAL STATUS (DEACTIVATE/EXPIRE)
// // =====================================
// exports.updateDealStatus = async (req, res) => {
//   try {
//     const { id } = req.params;
//     const { isActive } = req.body;

//     const updatedDeal = await Deal.findByIdAndUpdate(
//       id,
//       { isActive },
//       { new: true },
//     ).populate("restaurantId", "name logo");

//     if (!updatedDeal) {
//       return res
//         .status(404)
//         .json({ success: false, message: "Deal not found" });
//     }

//     const io = req.app.get("io");
//     if (io) {
//       io.emit("dealStatusChanged", {
//         dealId: updatedDeal._id,
//         isActive: updatedDeal.isActive,
//       });
//     }

//     return res.status(200).json({
//       success: true,
//       message: "Deal status updated",
//       deal: updatedDeal,
//     });
//   } catch (err) {
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

const Deal = require("../models/Deal");
const VendorBranch = require("../models/VendorBranch");
const { offersForVendor } = require("../utils/offerScope");
const {
  handleImageUploads,
  uploadSingleToCloudinary,
} = require("../utils/cloudinaryUpload");

// Helper 1: Safe JSON Parser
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

// Helper 2: Safe Mongo ObjectIds Array Extractor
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

// ================= CREATE DEAL =================
exports.createDeal = async (req, res) => {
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

    const { dealName, dealType, startDate, endDate } = req.body;

    if (
      ["bogo_deal", "combo_deal"].includes((dealType || "").toLowerCase()) &&
      vendorScope !== "single"
    ) {
      return res.status(400).json({
        success: false,
        message: "BOGO and Combo deals can only be applied to a single vendor.",
      });
    }

    if (!dealName || !dealType || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message:
          "dealName, dealType, startDate, and endDate are required fields.",
      });
    }

    let bannerImage = "";
    if (typeof handleImageUploads === "function") {
      const uploadedImages = await handleImageUploads(
        req,
        "dealBanner",
        "deals",
      );
      if (uploadedImages && uploadedImages.length > 0)
        bannerImage = uploadedImages[0];
    } else if (typeof uploadSingleToCloudinary === "function") {
      const fileObj =
        req.file ||
        (req.files && req.files["dealBanner"] && req.files["dealBanner"][0]) ||
        (req.files && req.files[0]);

      if (fileObj) {
        bannerImage = await uploadSingleToCloudinary(fileObj, "deals");
      } else if (typeof req.body.dealBanner === "string") {
        bannerImage = req.body.dealBanner;
      }
    }

    let rawOfferDetails = parseJsonField(req.body.offerDetails, {});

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

    // // Handle custom fields formatting if dealType is custom_deal
    // // let formattedOfferDetails = { ...offerDetails };
    // if (dealType === "custom_deal") {
    //   // Ensure customFields is stored safely as an array of objects or map
    //   if (rawOfferDetails.customFields && Array.isArray(rawOfferDetails.customFields)) {
    //     formattedOfferDetails.customFields = rawOfferDetails.customFields.map(field => ({
    //       name: field.name || field.key,
    //       value: field.value,
    //     }));
    //   }
    // }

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

    const dealData = {
      ...req.body,
      vendorScope,
      vendorId,
      vendorIds,
      branchId: req.body.branchId || null,
      dealName,
      dealType: dealType.toLowerCase(),
      dealBanner: bannerImage || req.body.dealBanner || "",
      placement: req.body.placement || "deals_section",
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

    const deal = await Deal.create(dealData);

    return res.status(201).json({
      success: true,
      message: "Deal created successfully",
      deal,
    });
  } catch (err) {
    console.error("CREATE DEAL ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};
// Get All Deals (Identical response structure to getAllCampaigns)
// exports.getAllDeals = async (req, res) => {
//   try {
//     const {
//       search,
//       isActive,
//       dealType,
//       branchId,
//       page = 1,
//       limit = 20,
//     } = req.query;

//     const query = {};

//     if (search) {
//       query.$or = [
//         { dealName: new RegExp(search, "i") },
//         { "offerDetails.dealTitle": new RegExp(search, "i") },
//       ];
//     }

//     if (isActive !== undefined) query.isActive = isActive === "true";
//     if (dealType && dealType !== "all") query.dealType = dealType;
//     if (branchId) query.branchId = branchId;

//     const pageNum = Math.max(parseInt(page, 10) || 1, 1);
//     const limitNum = Math.max(parseInt(limit, 10) || 20, 1);
//     const skip = (pageNum - 1) * limitNum;

//     if (endDate) {
//     }

//     const [deals, total] = await Promise.all([
//       Deal.find(query)
//         .populate("vendorId", "businessName logo rating")
//         .populate(
//           "branchId",
//           "branchName address area city phone isOpen isActive",
//         )
//         .populate("offerDetails.freeItemId", "name price image")
//         .populate("offerDetails.comboItems", "name price image")
//         .populate("offerDetails.itemsIncluded.product", "name price image")
//         .populate("applicableCategories", "name")
//         .populate("applicableProducts", "name price image")
//         .sort({ createdAt: -1 })
//         .skip(skip)
//         .limit(limitNum)
//         .lean(),
//       Deal.countDocuments(query),
//     ]);

//     const vendorIds = [
//       ...new Set(
//         deals.map((d) => d.vendorId?._id || d.vendorId).filter(Boolean),
//       ),
//     ];
//     const vendorBranches = await VendorBranch.find({
//       vendorId: { $in: vendorIds },
//     }).lean();

//     return res.status(200).json({
//       success: true,
//       count: deals.length,
//       total,
//       page: pageNum,
//       totalPages: Math.ceil(total / limitNum) || 1,
//       deals,
//       vendorBranches, // Exact top-level key like campaigns response
//     });
//   } catch (err) {
//     console.error("GET DEALS ERROR:", err);
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

exports.getAllDeals = async (req, res) => {
  try {
    const {
      search,
      isActive,
      dealType,
      branchId,
      includeExpired, // Optional: pass true from admin if you want to see expired deals too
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
        { dealName: new RegExp(search, "i") },
        { "offerDetails.dealTitle": new RegExp(search, "i") },
      ];
    }

    if (isActive !== undefined) query.isActive = isActive === "true";
    if (dealType && dealType !== "all") query.dealType = dealType;
    if (branchId) query.branchId = branchId;

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.max(parseInt(limit, 10) || 20, 1);
    const skip = (pageNum - 1) * limitNum;

    const [deals, total] = await Promise.all([
      Deal.find(query)
        .populate("vendorId", "businessName logo rating")
        .populate("vendorIds", "businessName logo rating")
        .populate(
          "branchId",
          "branchName address area city phone isOpen isActive",
        )
        .populate("offerDetails.freeItemId", "name price image")
        .populate("offerDetails.comboItems", "name price image")
        .populate("offerDetails.itemsIncluded.product", "name price image")
        .populate("applicableCategories", "name")
        .populate("applicableProducts", "name price image")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Deal.countDocuments(query),
    ]);

    const vendorIds = [
      ...new Set(
        deals.map((d) => d.vendorId?._id || d.vendorId).filter(Boolean),
      ),
    ];
    const vendorBranches = await VendorBranch.find({
      vendorId: { $in: vendorIds },
    }).lean();

    return res.status(200).json({
      success: true,
      count: deals.length,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum) || 1,
      deals,
      vendorBranches,
    });
  } catch (err) {
    console.error("GET DEALS ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Get All Vendor Deals (Identical response structure to getAllCampaigns)
exports.getAllVendorDeals = async (req, res) => {
  try {
    const { vendorId } = req.params;
    const {
      search,
      isActive,
      dealType,
      branchId,
      endDate,
      page = 1,
      limit = 20,
    } = req.query;

    const query = {};

    if (search) {
      query.$or = [
        { dealName: new RegExp(search, "i") },
        { "offerDetails.dealTitle": new RegExp(search, "i") },
      ];
    }

    if (isActive !== undefined) query.isActive = isActive === "true";
    if (dealType && dealType !== "all") query.dealType = dealType;
    if (branchId) query.branchId = branchId;

    if (endDate) {
      query.endDate = { $gte: now };
    }

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.max(parseInt(limit, 10) || 20, 1);
    const skip = (pageNum - 1) * limitNum;

    const [deals, total] = await Promise.all([
      Deal.find({ ...query, ...offersForVendor(vendorId) })
        .populate("vendorId", "businessName logo rating")
        .populate(
          "branchId",
          "branchName address area city phone isOpen isActive",
        )
        .populate("offerDetails.freeItemId", "name price image")
        .populate("offerDetails.comboItems", "name price image")
        .populate("offerDetails.itemsIncluded.product", "name price image")
        .populate("applicableCategories", "name")
        .populate("applicableProducts", "name price image")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Deal.countDocuments({ ...query, ...offersForVendor(vendorId) }),
    ]);

    const vendorIds = [
      ...new Set(
        deals.map((d) => d.vendorId?._id || d.vendorId).filter(Boolean),
      ),
    ];
    const vendorBranches = await VendorBranch.find({
      vendorId: { $in: vendorIds },
    }).lean();

    return res.status(200).json({
      success: true,
      count: deals.length,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum) || 1,
      deals,
      vendorBranches, // Exact top-level key like campaigns response
    });
  } catch (err) {
    console.error("GET DEALS ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Get Single Deal by ID
exports.getDealById = async (req, res) => {
  try {
    const deal = await Deal.findById(req.params.id)
      .populate("vendorId", "businessName logo rating")
      .populate(
        "branchId",
        "branchName address area city phone isOpen isActive",
      )
      .populate("offerDetails.freeItemId")
      .populate("offerDetails.comboItems")
      .populate("offerDetails.itemsIncluded.product")
      .populate("applicableCategories")
      .populate("applicableProducts");

    if (!deal) {
      return res
        .status(404)
        .json({ success: false, message: "Deal not found" });
    }

    return res.status(200).json({ success: true, deal });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Update Deal
exports.updateDeal = async (req, res) => {
  try {
    const deal = await Deal.findById(req.params.id);
    if (!deal) {
      return res
        .status(404)
        .json({ success: false, message: "Deal not found" });
    }

    let bannerImage = "";
    if (typeof handleImageUploads === "function") {
      const uploadedImages = await handleImageUploads(
        req,
        "dealBanner",
        "deals",
      );
      if (uploadedImages && uploadedImages.length > 0)
        bannerImage = uploadedImages[0];
    } else if (typeof uploadSingleToCloudinary === "function") {
      const fileObj =
        req.file ||
        (req.files && req.files["dealBanner"] && req.files["dealBanner"][0]) ||
        (req.files && req.files[0]);

      if (fileObj) {
        bannerImage = await uploadSingleToCloudinary(fileObj, "deals");
      } else if (
        typeof req.body.dealBanner === "string" &&
        req.body.dealBanner.trim() !== ""
      ) {
        bannerImage = req.body.dealBanner;
      }
    }
    deal.dealBanner = bannerImage || deal.dealBanner;

    const safeJsonParse = (value, fallback) => {
      if (value === undefined || value === null) return fallback;
      if (typeof value === "string") {
        try {
          const parsed = JSON.parse(value);
          if (typeof parsed === "string") {
            try {
              return JSON.parse(parsed);
            } catch {
              return parsed;
            }
          }
          return parsed;
        } catch {
          return fallback;
        }
      }
      return value;
    };

    // // Handle offerDetails and custom_deal custom fields formatting
    //     if (offerDetails) {
    //       let formattedOfferDetails = {
    //         ...(existingDeal.offerDetails?.toObject?.() || existingDeal.offerDetails || {}),
    //         ...offerDetails,
    //       };

    //       const targetDealType = dealType || existingDeal.dealType;
    //       if (targetDealType === "custom_deal" && offerDetails.customFields && Array.isArray(offerDetails.customFields)) {
    //         formattedOfferDetails.customFields = offerDetails.customFields.map((field) => ({
    //           name: field.name || field.key,
    //           value: field.value,
    //         }));
    //       }
    //       updateData.offerDetails = formattedOfferDetails;
    //     }

    // 1. Update offerDetails & itemsIncluded
    if (req.body.offerDetails !== undefined) {
      const incomingOfferDetails = safeJsonParse(
        req.body.offerDetails,
        deal.offerDetails || {},
      );
      const updatedOfferDetails = {
        ...(deal.offerDetails ? deal.offerDetails.toObject() : {}),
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

      deal.offerDetails = updatedOfferDetails;
      deal.markModified("offerDetails");
    }

    // 2. Update applicableProducts
    if (req.body.applicableProducts !== undefined) {
      const parsedProducts = safeJsonParse(req.body.applicableProducts, []);
      deal.applicableProducts = Array.isArray(parsedProducts)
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

    if (req.body.applicableCategories !== undefined) {
      const parsedCategories = safeJsonParse(req.body.applicableCategories, []);
      deal.applicableCategories = Array.isArray(parsedCategories)
        ? parsedCategories.filter((id) => id && id !== "[]")
        : [];
    }

    if (req.body.applicableCategoryNames !== undefined) {
      const parsedCatNames = safeJsonParse(req.body.applicableCategoryNames, []);
      deal.applicableCategoryNames = Array.isArray(parsedCatNames)
        ? parsedCatNames.map((s) => String(s).trim()).filter(Boolean)
        : [];
    }

    if (req.body.eligibleCustomers !== undefined) {
      const parsedCustomers = safeJsonParse(req.body.eligibleCustomers, "all");
      deal.eligibleCustomers =
        typeof parsedCustomers === "string" ? parsedCustomers : "all";
    }

    // 3. Primitive & Vendor Scope Fields
    if (req.body.vendorScope !== undefined) {
      deal.vendorScope = req.body.vendorScope;
    }
    if (deal.vendorScope === "all") {
      deal.vendorId = null;
      deal.vendorIds = [];
    } else if (deal.vendorScope === "multiple") {
      deal.vendorId = null;
      if (req.body.vendorIds !== undefined) {
        deal.vendorIds = parseObjectIdArray(req.body.vendorIds);
      }
    } else {
      deal.vendorIds = [];
      if (req.body.vendorId !== undefined) {
        deal.vendorId = req.body.vendorId || null;
      }
    }

    const simpleFields = [
      "dealName", "dealType", "branchId", "description", "appliesTo", "placement",
      "startDate", "endDate", "startTime", "endTime",
      "minOrderAmount", "maxDiscountAmount", "usageLimit", "perCustomerLimit", "isActive",
    ];

    simpleFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        if (field === "isActive") {
          deal.isActive = String(req.body[field]) === "true";
        } else if (
          [
            "minOrderAmount",
            "maxDiscountAmount",
            "usageLimit",
            "perCustomerLimit",
          ].includes(field)
        ) {
          deal[field] =
            req.body[field] !== null && req.body[field] !== ""
              ? Number(req.body[field])
              : null;
        } else {
          deal[field] = req.body[field];
        }
      }
    });

    await deal.save();

    return res.status(200).json({
      success: true,
      message: "Deal updated successfully",
      deal,
    });
  } catch (err) {
    console.error("UPDATE DEAL ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Delete Deal
exports.deleteDeal = async (req, res) => {
  try {
    const deal = await Deal.findByIdAndDelete(req.params.id);
    if (!deal) {
      return res
        .status(404)
        .json({ success: false, message: "Deal not found" });
    }

    return res
      .status(200)
      .json({ success: true, message: "Deal deleted successfully" });
  } catch (err) {
    console.error("DELETE DEAL ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Toggle Availability
exports.toggleDealAvailability = async (req, res) => {
  try {
    const deal = await Deal.findById(req.params.id);
    if (!deal) {
      return res
        .status(404)
        .json({ success: false, message: "Deal not found" });
    }

    deal.isActive = !deal.isActive;
    await deal.save();

    return res.status(200).json({
      success: true,
      message: `Deal ${deal.isActive ? "activated" : "deactivated"} successfully`,
      isActive: deal.isActive,
    });
  } catch (err) {
    console.error("TOGGLE DEAL AVAILABILITY ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Dynamic Form Configuration for Deals Frontend
exports.getDealFormConfig = async (req, res) => {
  try {
    const { dealType } = req.query;

    const formConfig = {
      dealType: dealType || "discount_deal",
      sections: [
        {
          sectionId: "basic_info",
          sectionTitle: "1. Deal Information",
          fields: [
            {
              name: "dealName",
              label: "Deal Name",
              type: "text",
              required: true,
              placeholder: "e.g. Fit For Three / Midnight Crave",
              defaultValue: "",
            },
            {
              name: "branchId",
              label: "Branch",
              type: "select",
              required: false,
              placeholder: "Select branch (Optional)",
              options: [],
            },
            {
              name: "description",
              label: "Description",
              type: "textarea",
              required: false,
              placeholder: "Describe items or rules included in this deal...",
              defaultValue: "",
            },
          ],
        },
      ],
    };

    let offerFields = [];

    switch (dealType?.toLowerCase()) {
      case "flash_deal":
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
            defaultValue: 0,
          },
          {
            name: "minOrderAmount",
            label: "Minimum Order Amount (Rs.)",
            type: "number",
            required: false,
            placeholder: "e.g. 1000",
            defaultValue: 0,
          },
          {
            name: "maxDiscountAmount",
            label: "Maximum Discount (Rs.)",
            type: "number",
            required: false,
            placeholder: "e.g. 500",
            defaultValue: 0,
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
            placeholder: "Select free item",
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
            placeholder: "e.g. Fit For Three",
            defaultValue: "",
          },
          {
            name: "offerDetails.itemsIncluded",
            label: "Items Included",
            type: "array_items",
            required: true,
            placeholder: "Add products or custom items...",
            defaultValue: [],
          },
          {
            name: "offerDetails.originalPrice",
            label: "Original Price (Rs.)",
            type: "number",
            required: false,
            placeholder: "2800",
            defaultValue: 0,
          },
          {
            name: "offerDetails.dealPrice",
            label: "Deal Price (Rs.)",
            type: "number",
            required: true,
            placeholder: "2299",
            defaultValue: 0,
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
            defaultValue: 0,
          },
          {
            name: "offerDetails.maxDeliveryDiscount",
            label: "Maximum Delivery Discount (Rs.)",
            type: "number",
            required: false,
            placeholder: "150",
            defaultValue: 0,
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
            placeholder: "Get 30% OFF with Card",
            defaultValue: "",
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
            defaultValue: 0,
          },
        ];
        break;

      // case "custom_deal":
      //   offerFields = [
      //     {
      //       name: "offerDetails.customFields",
      //       label: "Custom Deal Attributes",
      //       type: "key_value_pairs",
      //       required: true,
      //       placeholder: "Add custom name and value pairs...",
      //       defaultValue: [],
      //       description:
      //         "Add custom fields with their respective names and values for this deal.",
      //     },
      //     {
      //       name: "offerDetails.dealPrice",
      //       label: "Deal Price (Rs.)",
      //       type: "number",
      //       required: true,
      //       placeholder: "e.g. 1500",
      //       defaultValue: 0,
      //     },
      //   ];
      //   break;

      // default:
        offerFields = [
          {
            name: "offerDetails.dealTitle",
            label: "Deal Title",
            type: "text",
            required: true,
            placeholder: "Special Deal",
            defaultValue: "",
          },
          {
            name: "offerDetails.discountValue",
            label: "Discount Value",
            type: "number",
            required: false,
            placeholder: "20",
            defaultValue: 0,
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

    formConfig.sections.push({
      sectionId: "offer_details",
      sectionTitle: "2. Offer Details",
      fields: offerFields,
    });

    formConfig.sections.push({
      sectionId: "applies_on",
      sectionTitle: "3. Applies On",
      fields: [
        {
          name: "appliesTo",
          label: "Apply Deal To",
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

    formConfig.sections.push(
      {
        sectionId: "schedule",
        sectionTitle: "4. Deal Schedule",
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
            defaultValue: "00:00",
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
        sectionTitle: "5. Deal Banner",
        fields: [
          {
            name: "dealBanner",
            label: "Deal Banner Image",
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
    console.error("GET DEAL CONFIG ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};
