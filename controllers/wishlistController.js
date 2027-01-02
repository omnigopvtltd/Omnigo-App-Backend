// const User = require("../models/User");
// const Product = require("../models/Product");

// // ADD / REMOVE FAVORITE
// exports.toggleFavorite = async (req, res) => {
//   try {
//     const { productId } = req.body;

//     const product = await Product.findById(productId);

//     if (!product) {
//       return res.status(404).json({
//         success: false,
//         message: "Product not found",
//       });
//     }

//     const user = await User.findById(req.user.id);

//     const exists = user.favorites.some(
//       (id) => id.toString() === productId
//     );

//     if (exists) {
//       user.favorites = user.favorites.filter(
//         (id) => id.toString() !== productId
//       );

//       await user.save();

//       return res.json({
//         success: true,
//         message: "Removed from favorites",
//         isFavorite: false,
//       });
//     }

//     user.favorites.push(productId);

//     await user.save();

//     res.json({
//       success: true,
//       message: "Added to favorites",
//       isFavorite: true,
//     });

//   } catch (err) {
//     console.log(err);

//     res.status(500).json({
//       success: false,
//       message: "Server Error",
//     });
//   }
// };

// // GET ALL FAVORITES
// exports.getFavorites = async (req, res) => {
//   try {

//     const user = await User.findById(req.user.id)
//       .populate("favorites");

//     res.json({
//       success: true,
//       total: user.favorites.length,
//       favorites: user.favorites,
//     });

//   } catch (err) {

//     res.status(500).json({
//       success: false,
//       message: "Server Error",
//     });

//   }
// };

// // CHECK FAVORITE STATUS
// exports.checkFavorite = async (req, res) => {
//   try {

//     const user = await User.findById(req.user.id);

//     const isFavorite = user.favorites.some(
//       (id) =>
//         id.toString() === req.params.productId
//     );

//     res.json({
//       success: true,
//       isFavorite,
//     });

//   } catch (err) {

//     res.status(500).json({
//       success: false,
//       message: "Server Error",
//     });

//   }
// };

// // REMOVE FAVORITE
// exports.removeFavorite = async (req, res) => {
//   try {
//     const { productId } = req.params;

//     const user = await User.findById(req.user.id);

//     user.favorites = user.favorites.filter(
//       (id) => id.toString() !== productId
//     );

//     await user.save();

//     res.json({
//       success: true,
//       message: "Favorite removed successfully",
//       favorites: user.favorites,
//     });

//   } catch (err) {
//     console.log(err);

//     res.status(500).json({
//       success: false,
//       message: "Server Error",
//     });
//   }
// };
const User = require("../models/User");
const Product = require("../models/Product");
const Vendor = require("../models/Vendor");
const Campaign = require("../models/Campaign");
const Order = require("../models/Order");
const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const { isSpecificDealForProduct } = require("../utils/specificDeals");

// Helper: Evaluates Best Deal for a given product
const applyUniversalDealToProduct = async (productObj, activePromos = []) => {
  const prodVendorId = productObj.vendorId?._id
    ? productObj.vendorId._id.toString()
    : productObj.vendorId
      ? productObj.vendorId.toString()
      : null;

  const prodIdStr = productObj._id ? productObj._id.toString() : null;
  const prodCatStr = (productObj.category?.name || productObj.category || "")
    .toString()
    .toLowerCase();

  if (!prodVendorId || !activePromos.length) {
    return {
      discountPrice: productObj.discountPrice || 0,
      hasActiveDeal: false,
      tag: null,
    };
  }

  // 1. Filter deals applicable to this vendor
  const vendorPromos = activePromos.filter((promo) => {
    const pVendorId = promo.vendorId?._id
      ? promo.vendorId._id.toString()
      : promo.vendorId
        ? promo.vendorId.toString()
        : null;

    return !pVendorId || pVendorId === prodVendorId;
  });

  // 2. Separate matching deals by precedence scope
  const itemSpecificPromos = [];
  const categoryPromos = [];
  const storeWidePromos = [];

  for (const promo of vendorPromos) {
    const appliesTo = promo.appliesTo || "all_items";

    // A. Specific Product Match
    if (isSpecificDealForProduct(promo, prodIdStr)) {
      itemSpecificPromos.push(promo);
    }
    // B. Category Match
    else if (appliesTo === "category") {
      const catList = promo.applicableCategories || [];

      const matchResults = await Promise.all(
        catList.map(async (cat) => {
          let catDoc =
            cat && (cat.name || cat.categoryName || cat.slug) ? cat : null;

          if (!catDoc) {
            catDoc = await FoodCategories.findById(cat._id || cat).lean();
          }

          if (!catDoc) return false;

          const catName = (
            catDoc.name ||
            catDoc.categoryName ||
            catDoc.slug ||
            catDoc.categorySlug ||
            ""
          )
            .toString()
            .trim()
            .toLowerCase();

          return catName === prodCatStr.trim().toLowerCase();
        }),
      );

      console.log("Matched Results ", matchResults);
      const isMatched = matchResults.some(Boolean);
      console.log(isMatched);
      if (isMatched) {
        console.log("CATEGORY PROMO MATCHED:", promo);
        categoryPromos.push(promo);
      }
    }
    // C. Storewide Match
    else if (appliesTo === "all_items") {
      storeWidePromos.push(promo);
    }
  }

  // 📌 GOLDEN PRECEDENCE RULE: Item > Category > Storewide
  let candidatePromos = [];
  if (itemSpecificPromos.length > 0) {
    candidatePromos = itemSpecificPromos;
  } else if (categoryPromos.length > 0) {
    console.log(
      "CATEGORY PROMOS FOUND:",
      categoryPromos.map((p) => p._id),
    );
    candidatePromos = categoryPromos;
  } else {
    candidatePromos = storeWidePromos;
  }

  // 3. Calculate Best Discount from Eligible Candidates
  let bestDiscountPrice = productObj.price;
  let hasActiveDeal = false;
  let dealTag = null;

console.log("Candidate Promos for Product", productObj._id, candidatePromos, candidatePromos.map((p) => p._id));
  candidatePromos.forEach((promo) => {
    const offer = promo.offerDetails || {};
    const discountType =
      offer.discountType || promo.discountType || "percentage";
    const discountVal = Number(
      offer.discountValue !== undefined
        ? offer.discountValue
        : promo.discountValue || 0,
    );
    const maxCap = Number(offer.maxDiscountAmount || 0);

    let calculatedPrice = productObj.price;
    let tagString = null;

    if (offer.offerType === "special_price" && offer.dealPrice > 0) {
      calculatedPrice = offer.dealPrice;
      tagString = `Rs. ${offer.dealPrice} SPECIAL`;
    } else if (discountType === "percentage" && discountVal > 0) {
      let rawDiscount = (productObj.price * discountVal) / 100;
      if (maxCap > 0) rawDiscount = Math.min(rawDiscount, maxCap);
      calculatedPrice = Math.max(0, Math.round(productObj.price - rawDiscount));
      tagString = `${discountVal}% OFF`;
    } else if (
      (discountType === "fixed_amount" || discountType === "fixed") &&
      discountVal > 0
    ) {
      calculatedPrice = Math.max(0, productObj.price - discountVal);
      tagString = `Rs. ${discountVal} OFF`;
    }

    if (calculatedPrice < bestDiscountPrice) {
      bestDiscountPrice = calculatedPrice;
      hasActiveDeal = true;
      dealTag = tagString || promo.dealName || promo.campaignName || "DEAL";
    }
  });

  console.log("Best Deal for Product", productObj._id, bestDiscountPrice, hasActiveDeal, dealTag);
  return {
    discountPrice: bestDiscountPrice,
    hasActiveDeal,
    tag: dealTag,
  };
};


// Helper to get Model dynamically based on target type
const getTargetModel = (type) => {
  const modelType = (type || "product").toLowerCase();
  switch (modelType) {
    case "vendor":
      return Vendor;
    case "campaign":
      return Campaign;
    case "deal":
      return Deal;
    case "order":
      return Order;
    case "product":
    default:
      return Product;
  }
};

// 1. UNIVERSAL TOGGLE FAVORITE (For Products, Vendors, Campaigns, Orders)
exports.toggleFavorite = async (req, res) => {
  try {
    const { productId, itemId, type = "product" } = req.body;
    const userId = req.user.id;
    
    // Support both productId or generic itemId
    const targetId = itemId || productId;

    if (!mongoose.Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Item ID",
      });
    }

    const TargetModel = getTargetModel(type);
    const item = await TargetModel.findById(targetId);

    if (!item) {
      return res.status(404).json({
        success: false,
        message: `${type} not found`,
      });
    }

    const likesList = item.likes || [];
    const isLiked = likesList.some(
      (id) => id.toString() === userId.toString()
    );

    let updatedItem;

    if (isLiked) {
      // Remove userId from likes array
      updatedItem = await TargetModel.findByIdAndUpdate(
        targetId,
        { $pull: { likes: userId } },
        { new: true }
      );

      return res.status(200).json({
        success: true,
        message: `Removed from favorites`,
        isFavorite: false,
        isFavourite: false,
        data: {
          ...updatedItem.toObject(),
          isFavorite: false,
          isFavourite: false,
        },
      });
    }

    // Add userId to likes array
    updatedItem = await TargetModel.findByIdAndUpdate(
      targetId,
      { $addToSet: { likes: userId } },
      { new: true }
    );

    return res.status(200).json({
      success: true,
      message: `Added to favorites`,
      isFavorite: true,
      isFavourite: true,
      data: {
        ...updatedItem.toObject(),
        isFavorite: true,
        isFavourite: true,
      },
    });
  } catch (err) {
    console.error("TOGGLE FAVORITE ERROR:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
};

// 2. GET ALL FAVORITES FOR CURRENT USER BY TYPE
exports.getFavorites = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const { type = "product" } = req.query; // e.g. /favorites?type=vendor
    const normalizedType = type.toLowerCase().trim();

    const TargetModel = getTargetModel(normalizedType);
    const rawFavorites = await TargetModel.find({ likes: userId }).lean();

    let favorites = [];

    // Agar type 'product' hai to deals, campaigns aur vendor details bhi attach karein
    if (normalizedType === "product" || normalizedType === "products") {
      const now = new Date();
      const vendorIds = [
        ...new Set(
          rawFavorites.map((p) => p.vendorId?.toString()).filter(Boolean),
        ),
      ];

      const [vendors, activeDeals, activeCampaigns] = await Promise.all([
        vendorIds.length
          ? Vendor.find({ _id: { $in: vendorIds } })
              .select("_id businessName logo")
              .lean()
          : [],

        Deal.find({
          isActive: true,
          appliesTo: { $in: ["all_items", "category", "specific_items"] },
          $or: [
            { startDate: { $lte: now }, endDate: { $gte: now } },
            { startDateTime: { $lte: now }, endDateTime: { $gte: now } },
          ],
        })
          .populate("applicableCategories", "name")
          .lean(),

        Campaign.find({
          isActive: true,
          appliesTo: { $in: ["all_items", "category"] },
          $or: [
            { startDate: { $lte: now }, endDate: { $gte: now } },
            { startDateTime: { $lte: now }, endDateTime: { $gte: now } },
          ],
        })
          .populate("applicableCategories", "name")
          .lean(),
      ]);

      const activePromos = [...activeDeals, ...activeCampaigns];
      const vendorMap = new Map(vendors.map((v) => [v._id.toString(), v]));

      favorites = await Promise.all(
        rawFavorites.map(async (product) => {
          const vendor = product.vendorId
            ? vendorMap.get(product.vendorId.toString())
            : null;

          const dealData = await applyUniversalDealToProduct(
            product,
            activePromos,
          );

          return {
            ...product,
            images: product.images || [],
            weight: product.weight || "",
            discountPrice:
              dealData.hasActiveDeal === true
                ? dealData.discountPrice
                : product.discountPrice || 0,
            hasActiveDeal: dealData.hasActiveDeal,
            tag: dealData.tag,
            isFavorite: true,
            isFavourite: true,
            vendor: vendor
              ? {
                  _id: vendor._id,
                  name: vendor.businessName,
                  logo: vendor.logo,
                }
              : null,
          };
        }),
      );
    } else {
      // Baqi types (vendor, campaign, deal) ke liye standard format
      favorites = rawFavorites.map((item) => ({
        ...item,
        isFavorite: true,
        isFavourite: true,
      }));
    }

    return res.status(200).json({
      success: true,
      type: normalizedType,
      total: favorites.length,
      favorites,
    });
  } catch (err) {
    console.error("GET FAVORITES ERROR:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
};

// ========================================================
// GET ALL FAVORITES (Products, Vendors, Campaigns, Deals)
// ========================================================
exports.getAllFavorites = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const now = new Date();

    // 1. Fetch favorites & active deals/campaigns in parallel
    const [products, vendors, campaigns, deals, activeDeals, activeCampaigns] =
      await Promise.all([
        Product.find({ likes: userId }).lean(),
        Vendor.find({ likes: userId }).lean(),
        Campaign.find({ likes: userId }).lean(),
        Deal.find({ likes: userId }).lean(),

        Deal.find({
          isActive: true,
          appliesTo: { $in: ["all_items", "category", "specific_items"] },
          $or: [
            { startDate: { $lte: now }, endDate: { $gte: now } },
            { startDateTime: { $lte: now }, endDateTime: { $gte: now } },
          ],
        })
          .populate("applicableCategories", "name")
          .lean(),

        Campaign.find({
          isActive: true,
          appliesTo: { $in: ["all_items", "category"] },
          $or: [
            { startDate: { $lte: now }, endDate: { $gte: now } },
            { startDateTime: { $lte: now }, endDateTime: { $gte: now } },
          ],
        })
          .populate("applicableCategories", "name")
          .lean(),
      ]);

    const activePromos = [...activeDeals, ...activeCampaigns];

    // 2. Fetch product vendors (if products exist)
    const productVendorIds = [
      ...new Set(products.map((p) => p.vendorId?.toString()).filter(Boolean)),
    ];
    const productVendors = productVendorIds.length
      ? await Vendor.find({ _id: { $in: productVendorIds } })
          .select("_id businessName logo")
          .lean()
      : [];
    const vendorMap = new Map(
      productVendors.map((v) => [v._id.toString(), v]),
    );

    // 3. Apply Universal Deal Calculations & attach vendor info to favorite products
    const formattedProducts = await Promise.all(
      products.map(async (product) => {
        const vendor = product.vendorId
          ? vendorMap.get(product.vendorId.toString())
          : null;

        const dealData = await applyUniversalDealToProduct(
          product,
          activePromos,
        );

        return {
          ...product,
          images: product.images || [],
          weight: product.weight || "",
          discountPrice:
            dealData.hasActiveDeal === true
              ? dealData.discountPrice
              : product.discountPrice || 0,
          hasActiveDeal: dealData.hasActiveDeal,
          tag: dealData.tag,
          isFavorite: true,
          isFavourite: true,
          vendor: vendor
            ? {
                _id: vendor._id,
                name: vendor.businessName,
                logo: vendor.logo,
              }
            : null,
        };
      }),
    );

    // Helper function to attach isFavorite flag to remaining lists
    const formatFavorites = (items) =>
      items.map((item) => ({
        ...item,
        isFavorite: true,
        isFavourite: true,
      }));

    const formattedVendors = formatFavorites(vendors);
    const formattedCampaigns = formatFavorites(campaigns);
    const formattedDeals = formatFavorites(deals);

    const grandTotal =
      formattedProducts.length +
      formattedVendors.length +
      formattedCampaigns.length +
      formattedDeals.length;

    return res.status(200).json({
      success: true,
      totalFavorites: grandTotal,
      data: {
        products: formattedProducts,
        vendors: formattedVendors,
        campaigns: formattedCampaigns,
        deals: formattedDeals,
      },
    });
  } catch (err) {
    console.error("GET ALL FAVORITES ERROR:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
      error: err.message,
    });
  }
};
// 3. CHECK FAVORITE STATUS FOR SPECIFIC ITEM
exports.checkFavorite = async (req, res) => {
  try {
    const { productId } = req.params;
    const { type = "product" } = req.query;
    const userId = req.user.id;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Item ID",
      });
    }

    const TargetModel = getTargetModel(type);
    const item = await TargetModel.findById(productId);

    if (!item) {
      return res.status(404).json({
        success: false,
        message: `${type} not found`,
      });
    }

    const likesList = item.likes || [];
    const isFavorite = likesList.some(
      (id) => id.toString() === userId.toString()
    );

    return res.status(200).json({
      success: true,
      isFavorite,
      isFavourite: isFavorite,
    });
  } catch (err) {
    console.error("CHECK FAVORITE ERROR:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
};

// 4. DIRECTLY REMOVE FAVORITE VIA LIKES
exports.removeFavorite = async (req, res) => {
  try {
    const { productId } = req.params;
    const { type = "product" } = req.query;
    const userId = req.user.id;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Item ID",
      });
    }

    const TargetModel = getTargetModel(type);

    await TargetModel.findByIdAndUpdate(productId, {
      $pull: { likes: userId },
    });

    const rawFavorites = await TargetModel.find({ likes: userId });

    const updatedFavorites = rawFavorites.map((doc) => ({
      ...doc.toObject(),
      isFavorite: true,
      isFavourite: true,
    }));

    return res.status(200).json({
      success: true,
      message: "Favorite removed successfully",
      favorites: updatedFavorites,
    });
  } catch (err) {
    console.error("REMOVE FAVORITE ERROR:", err);
    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
};