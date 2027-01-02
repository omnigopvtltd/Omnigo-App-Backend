const Order = require("../models/Order");
const User = require("../models/User");
const Product = require("../models/Product");
const Restaurant = require("../models/Restaurant");
const RiderSessionParticipation = require("../models/RiderSessionParticipation");
// const Settings = require("../models/Settings"); // Ensured import for handleOrderAssignment
// const sendNotification = require("../utils/sendNotification");
const { processRiderBikeInstallment } = require("../helpers/bikeInstallment");
const Cart = require("../models/Cart");
const WalletTransaction = require("../models/WalletTransaction");
const Vendor = require("../models/Vendor");
const {
  sendNotification,
  sendNotificationToVendor,
} = require("../utils/sendNotification");
const { default: mongoose } = require("mongoose");
const VendorBranch = require("../models/VendorBranch");
const Deal = require("../models/Deal");
const Campaign = require("../models/Campaign");
const { repriceItems, settleOrderTotals } = require("../utils/offerPricing");
const locationService = require("../services/locationService");

exports.reverseGeocode = async (req, res) => {
  try {
    const { lat, lng } = req.query;

    if (!lat || !lng) {
      return res.status(400).json({
        success: false,
        message: "Latitude and Longitude are required",
      });
    }

    const result = await locationService.getAddressFromCoordinates(
      Number(lat),
      Number(lng),
    );

    if (!result.success) {
      return res.status(400).json(result);
    }

    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// Free Haversine helper (sirf sorting ke liye, zero API cost)
function getStraightDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
// ==========================================
// Calculate Delivery Charges API
// ==========================================
const axios = require("axios");

const GOOGLE_MAPS_BACKEND_KEY = process.env.GOOGLE_MAPS_BACKEND_KEY;

// Chakwal City Approximate Bounding Box
const CHAKWAL_BOUNDS = {
  minLat: 32.5,
  maxLat: 33.2,
  minLng: 72.2,
  maxLng: 73.1,
};

function isInsideChakwal(lat, lng) {
  return (
    lat >= CHAKWAL_BOUNDS.minLat &&
    lat <= CHAKWAL_BOUNDS.maxLat &&
    lng >= CHAKWAL_BOUNDS.minLng &&
    lng <= CHAKWAL_BOUNDS.maxLng
  );
}

// Pricing Formula: Rs. 100 for first 1 km, Rs. 25 per extra km
function calculateFeeFromKm(distanceKm) {
  const baseRate = 100;
  const perKmRate = 25;
  if (distanceKm <= 1) return baseRate;
  const extraKm = distanceKm - 1;
  return Math.round(baseRate + extraKm * perKmRate);
}

// ==========================================
// Weather (Open-Meteo Cached) & Peak Hours Helper
// ==========================================
let cachedChakwalWeather = {
  isBadWeather: false,
  reason: "",
  fetchedAt: 0,
};

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes cache
const BAD_WEATHER_CODES = new Set([
  45, 48, // Fog
  51, 53, 55, // Drizzle
  61, 63, 65, // Rain
  71, 73, 75, 77, // Snow / Sleet
  80, 81, 82, // Rain showers
  95, 96, 99, // Thunderstorm / Hail
]);

async function checkChakwalBadWeather() {
  const now = Date.now();
  if (now - cachedChakwalWeather.fetchedAt < WEATHER_CACHE_TTL_MS) {
    return cachedChakwalWeather;
  }

  try {
    const weatherUrl =
      "https://api.open-meteo.com/v1/forecast?latitude=32.9328&longitude=72.8630&current=precipitation,rain,showers,weather_code,wind_speed_10m&timezone=Asia%2FKarachi";
    const { data } = await axios.get(weatherUrl, { timeout: 3000 });
    const current = data?.current || {};

    const code = Number(current.weather_code ?? 0);
    const rain = Number(current.rain ?? 0);
    const showers = Number(current.showers ?? 0);
    const precipitation = Number(current.precipitation ?? 0);
    const windSpeed = Number(current.wind_speed_10m ?? 0);

    const isBad =
      BAD_WEATHER_CODES.has(code) ||
      rain > 0 ||
      showers > 0 ||
      precipitation > 0 ||
      windSpeed >= 35;

    cachedChakwalWeather = {
      isBadWeather: isBad,
      reason: isBad ? "Bad Weather" : "",
      fetchedAt: now,
    };
  } catch (err) {
    console.warn("Weather API fallback (normal weather assumed):", err.message);
  }

  return cachedChakwalWeather;
}

function checkPakistanPeakHours() {
  // Pakistan Standard Time (Asia/Karachi) mein exact hour & minute nikalein
  const pkString = new Date().toLocaleString("en-US", {
    timeZone: "Asia/Karachi",
    hour12: false,
  });
  const timePart = pkString.split(", ")[1] || "00:00:00";
  const [hourStr, minStr] = timePart.split(":");
  const totalMinutes = Number(hourStr) * 60 + Number(minStr);

  // Lunch Peak: 12:00 PM (780) - 2:00 PM (900) 14
  const isLunchPeak = totalMinutes >= 12 * 60 && totalMinutes <= 17 * 60;
  // Dinner Peak: 8:00 PM (1170) - 10:00 PM (1350)
  // const isDinnerPeak = totalMinutes >= 20 * 60 && totalMinutes <= 22 * 60;
const isDinnerPeak = totalMinutes >= 0 && totalMinutes <= 1 * 60 + 30;
  return {
    isPeakHour: isLunchPeak || isDinnerPeak,
    reason: isLunchPeak || isDinnerPeak ? "Peak Hours" : "",
  };
}

async function applyDeliverySurge(baseDeliveryFee) {
  const [weatherStatus, peakStatus] = await Promise.all([
    checkChakwalBadWeather(),
    Promise.resolve(checkPakistanPeakHours()),
  ]);

  const isSurgeApplied = weatherStatus.isBadWeather || peakStatus.isPeakHour;
  if (!isSurgeApplied) {
    return {
      baseDeliveryFee,
      surgePercentage: 0,
      surgeAmount: 0,
      finalDeliveryFee: baseDeliveryFee,
      isSurgeApplied: false,
      surgeReason: "",
    };
  }

  const surgePercentage = 8;
  const surgeAmount = Math.round((surgePercentage / 100) * baseDeliveryFee);
  console.log(surgeAmount)
  const finalDeliveryFee = baseDeliveryFee + surgeAmount;

  let surgeReason = "";
  if (weatherStatus.isBadWeather && peakStatus.isPeakHour) {
    surgeReason = "Peak Hours & Bad Weather";
  } else if (weatherStatus.isBadWeather) {
    surgeReason = weatherStatus.reason;
  } else {
    surgeReason = peakStatus.reason;
  }

  return {
    baseDeliveryFee,
    surgePercentage,
    surgeAmount,
    finalDeliveryFee,
    isSurgeApplied: true,
    surgeReason,
  };
}

/**
 * Single Google Routes API Call for Single OR Multi-Stop Route
 * Exact Google Maps Web jaisa distance aur live traffic time deta hai
 */
async function calculateMultiStopChakwalRoute(vendorStops, userLat, userLng) {
  if (!isInsideChakwal(Number(userLat), Number(userLng))) {
    throw new Error(
      "Sorry! Delivery abhi sirf Chakwal city mein available hai.",
    );
  }

  // FIX: User se sab se door wale store ko Stop 1 (origin) banayein taake rider seedha user ki taraf aaye
  const sortedVendorStops = [...vendorStops].sort((a, b) => {
    const distA = getStraightDistanceKm(
      a.lat,
      a.lng,
      Number(userLat),
      Number(userLng),
    );
    const distB = getStraightDistanceKm(
      b.lat,
      b.lng,
      Number(userLat),
      Number(userLng),
    );
    return distB - distA; // Farthest first
  });

  const url = "https://routes.googleapis.com/directions/v2:computeRoutes";

  const firstStop = sortedVendorStops[0];
  const intermediateStops = sortedVendorStops.slice(1);

  const requestBody = {
    origin: {
      location: {
        latLng: {
          latitude: Number(firstStop.lat),
          longitude: Number(firstStop.lng),
        },
      },
    },
    ...(intermediateStops.length > 0 && {
      intermediates: intermediateStops.map((stop) => ({
        location: {
          latLng: {
            latitude: Number(stop.lat),
            longitude: Number(stop.lng),
          },
        },
      })),
      optimizeWaypointOrder: true, // Sab se chota multi-stop sequence auto-select karega
    }),
    destination: {
      location: {
        latLng: {
          latitude: Number(userLat),
          longitude: Number(userLng),
        },
      },
    },
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_AWARE", // Google Maps web ke exact minutes ke liye
  };

  const headers = {
    "Content-Type": "application/json",
    "X-Goog-Api-Key": GOOGLE_MAPS_BACKEND_KEY,
    "X-Goog-FieldMask":
      "routes.distanceMeters,routes.duration,routes.legs.distanceMeters,routes.legs.duration,routes.optimizedIntermediateWaypointIndex",
  };

  const response = await axios.post(url, requestBody, { headers });
  const route = response.data.routes?.[0];

  if (!route || route.distanceMeters === undefined) {
    throw new Error("Route not found");
  }

  // Total Combined Route Distance & Time (Exact Google Maps Match)
  const totalDistanceKm = Number((route.distanceMeters / 1000).toFixed(2));
  const totalDurationSec = parseInt(
    (route.duration || "0s").replace("s", ""),
    10,
  );
  const totalEstimatedMins = Math.ceil(totalDurationSec / 60);

  // Reorder intermediate stops agar Google ne optimize kiya ho
  let orderedStops = [firstStop];
  if (
    intermediateStops.length > 0 &&
    Array.isArray(route.optimizedIntermediateWaypointIndex)
  ) {
    for (const idx of route.optimizedIntermediateWaypointIndex) {
      if (intermediateStops[idx]) {
        orderedStops.push(intermediateStops[idx]);
      }
    }
  } else {
    orderedStops = [...vendorStops];
  }

  let totalDeliveryFee = calculateFeeFromKm(totalDistanceKm);

  const legs = route.legs || [];
  let allocatedFee = 0;

  const enrichedStops = orderedStops.map((stop, idx) => {
    const leg = legs[idx] || {};
    const legDistanceKm = Number(((leg.distanceMeters || 0) / 1000).toFixed(2));
    const legDurationSec = parseInt(
      (leg.duration || "0s").replace("s", ""),
      10,
    );
    const legMins = Math.ceil(legDurationSec / 60);

    // Proportional fee distribution taake sum exact totalDeliveryFee ke barabar rahe
    let stopFee;
    if (idx === orderedStops.length - 1) {
      stopFee = totalDeliveryFee - allocatedFee;
    } else {
      stopFee =
        totalDistanceKm > 0
          ? Math.round((legDistanceKm / totalDistanceKm) * totalDeliveryFee)
          : totalDeliveryFee;
      allocatedFee += stopFee;
    }

    return {
      ...stop,
      stopNumber: idx + 1,
      distanceKm: legDistanceKm,
      estimatedTime: `${legMins} mins`,
      deliveryFee: stopFee,
    };
  });

  // 1. Total Route Distance ke mutabiq exact Delivery Fee
  //  totalDeliveryFee = calculateFeeFromKm(totalDistanceKm);
  // 3.68 km ke liye: 100 + (2.68 * 25) = Rs. 167

  // (Optional) Agar 1 se zyada vendors hon aur har extra pickup stop par koi extra fee lagani ho (abhi 0 rakhi hai):
  const extraStopFee = 0; // Aap isay 0, 20, ya 30 rakh sakte hain
  const finalDeliveryFee =
    totalDeliveryFee + (orderedStops.length - 1) * extraStopFee;

  return {
    distanceKm: totalDistanceKm,
    estimatedTime: `${totalEstimatedMins} mins`,
    deliveryFee: finalDeliveryFee,
    stops: enrichedStops,
  };
}

// ==========================================
// Calculate Delivery Charges API (Multi-Vendor Stops Supported)
// ==========================================
exports.calculateDeliveryFee = async (req, res) => {
  try {
    const { cart, userLat, userLng, promoDiscount, instructions } = req.body;

    let paymentMethod = "cash_on_delivery";
    let salesAndServiceTaxForUser = 5;
    let salesAndServiceTaxForRider = 25;

    if (!cart || userLat === undefined || userLng === undefined) {
      return res.status(400).json({
        success: false,
        message: "Cart, userLat aur userLng required hain",
      });
    }

    const cartItems = await Cart.findById(cart);
    if (!cartItems) {
      return res
        .status(404)
        .json({ success: false, message: "Cart nahi mila" });
    }
    await repriceItems(cartItems.items);
    if (cartItems.isModified()) await cartItems.save();
    console.log(cartItems);

    let subtotal = 0;

    // 1. Extract item IDs from cart items
    const itemIds = cartItems.items
      ?.map((item) => {
        item.productId || item._id;
        const price = Number(item.price) || 0;
        const quantity = Number(item.quantity) || 1;
        const total = price * quantity;
        subtotal += item.total;
        return item.productId || item._id;
      })
      .filter(Boolean);

    // 2. Fetch vendorIds from Product, Deal, and Campaign collections
    const [products, deals, campaigns] = await Promise.all([
      Product.find({ _id: { $in: itemIds } }).select("vendorId"),
      Deal.find({ _id: { $in: itemIds } }).select("vendorId"),
      Campaign.find({ _id: { $in: itemIds } }).select("vendorId"),
    ]);

    const extractedVendorIds = [
      ...products.map((p) => p.vendorId?.toString()),
      ...deals.map((d) => d.vendorId?.toString()),
      ...campaigns.map((c) => c.vendorId?.toString()),
      ...cartItems.items.map((item) => item.vendorId?.toString()),
    ].filter(Boolean);

    const vendorIds = [...new Set(extractedVendorIds)];

    if (vendorIds.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Koi active vendor nahi mila in items ke liye",
      });
    }

    // 3. Fetch Vendors and their Branches
    const [vendors, branches] = await Promise.all([
      Vendor.find({ _id: { $in: vendorIds } }),
      VendorBranch.find({ vendorId: { $in: vendorIds }, isActive: true }),
    ]);

    // 4. Collect valid vendor coordinates
    const validVendorStops = [];
    for (const vendor of vendors) {
      const matchedBranch = branches.find(
        (b) => b.vendorId.toString() === vendor._id.toString(),
      );

      if (!matchedBranch || !matchedBranch.location?.coordinates) continue;

      //  const hasOnlyGroceryItems =
      // formattedItems.length > 0 &&
      // formattedItems.every((item) => item.orderFrom === "grocery" || item.orderFrom === "pharmacy");

      console.log("vendor", vendor);
      const [vendorLat, vendorLng] = matchedBranch.location.coordinates;
      validVendorStops.push({
        vendorId: vendor._id,
        branchId: matchedBranch._id,
        businessName:
          vendor?.businessName || matchedBranch.branchName || "Vendor",
        businessType: vendor?.businessType || "",
        logo: vendor?.logo || "",
        address: matchedBranch.address || vendor.address || "",
        city: matchedBranch.city || vendor.city || "",
        country: matchedBranch.country || vendor.country || "",
        location: matchedBranch.location,
        lat: vendorLat,
        lng: vendorLng,
        status:
          vendor?.businessName == "Omnigo Mart" ||
          vendor?.businessName == "Omnigo Pharmacy"
            ? "ready"
            : "pending",
      });
    }

    if (validVendorStops.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Valid vendor branches nahi mil sake",
      });
    }

    // 5. Calculate Combined Route (1 Single Google API Call)
    const routeSummary = await calculateMultiStopChakwalRoute(
      validVendorStops,
      userLat,
      userLng,
    );

    // 5b. Apply 8% Surge if Bad Weather OR Peak Hours
    const surgeInfo = await applyDeliverySurge(routeSummary.deliveryFee);
    const effectiveDeliveryFee = surgeInfo.finalDeliveryFee;

    const stops = routeSummary.stops.map(
      ({ lat, lng, estimatedTime, ...rest }) => rest,
    );
    const breakdownDetails = routeSummary.stops.map((s) => ({
      vendorId: s.vendorId,
      businessName: s.businessName,
      distanceKm: s.distanceKm,
      estimatedTime: s.estimatedTime,
      deliveryFee: s.deliveryFee,
    }));

    const discount = Number(promoDiscount) || 0;

    if (subtotal >= 1 && subtotal <= 1000) {
      salesAndServiceTaxForUser = 5;
    } else if (subtotal >= 1001 && subtotal <= 2000) {
      salesAndServiceTaxForUser = 4;
    } else {
      salesAndServiceTaxForUser = 3;
    }

    const subtotalWithTax =
      (Number(salesAndServiceTaxForUser) / 100) * subtotal;

      const deliveryFeeWithSurge = routeSummary.deliveryFee + (surgeInfo.isSurgeApplied ? surgeInfo.surgeAmount : 0);
    const totalAmount =
      subtotal + subtotalWithTax + deliveryFeeWithSurge - discount;

   // Rider ko bhi surge-adjusted delivery fee ka 75% milega (25% platform tax ke baad)
    const riderAmountTax =
      (Number(salesAndServiceTaxForRider) / 100) * effectiveDeliveryFee;
    const riderAmount = Number((effectiveDeliveryFee - riderAmountTax).toFixed(2));

    console.log(
      "Rider Amount:",
      salesAndServiceTaxForRider,
      riderAmountTax,
      riderAmount,
    );

    return res.json({
      success: true,
      distanceKm: routeSummary.distanceKm,
      estimatedTime: routeSummary.estimatedTime,
      deliveryFee: deliveryFeeWithSurge,
      isSurgeApplied: surgeInfo.isSurgeApplied,
      surgePercentage: surgeInfo.surgePercentage,
      surgeAmount: surgeInfo.surgeAmount,
      surgeReason: surgeInfo.surgeReason,
      subtotal,
      salesAndServiceTaxForUser,
      taxAmountOfUser: subtotalWithTax,
      deliveryFeeWithTax: routeSummary.deliveryFee + subtotalWithTax,
      salesAndServiceTaxForRider,
      taxAmountOfRider: riderAmountTax,
      riderAmount,
      promoDiscount: discount,
      totalAmount,
      paymentMethod,
      instructions: instructions || "",
      stops,
      breakdown: breakdownDetails,
    });
  } catch (error) {
    console.error("Delivery Fee Error:", error);
    return res.status(400).json({ success: false, message: error.message });
  }
};

exports.createOrder = async (req, res) => {
  try {
    const {
      address,
      addressId,
      countedStops,
      isSurgeApplied,
      surgePercentage,
      surgeAmount,
      surgeReason,
      paymentMethod,
      promoDiscount,
      instructions,
      deliveryFee,
      distanceKm,
      estimatedTime,
      salesAndServiceTaxForUser,
      salesAndServiceTaxForRider,
      taxAmountOfRider,
      riderAmount,
      routingMetrics,
    } = req.body;

    const user = await User.findById({
      _id: req.user.id,
      addresses: { $elemMatch: { _id: addressId } },
    });
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    console.log(req.user.id);

    // Cart Validation
    const cart = await Cart.findOne({
      userId: req.user.id,
    });

    if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cart is empty",
      });
    }

    // Where a deal set the price, the cart is right and the app's totals follow
    const { subTotal, taxAmountOfUser, deliveryFeeWithTax, totalAmount } =
      settleOrderTotals(cart.items, req.body);

    // Process items & subtotal from Cart
    let subtotal = 0;
    const formattedItems = cart.items.map((item) => {
      const price = Number(item.price) || 0;
      const quantity = Number(item.quantity) || 1;
      const total = price * quantity;
      subtotal += Number(item.total) || 0;

      return {
        productId: item.productId,
        name: item.name,
        orderFrom: item.orderFrom || "fast-food",
        image: item.image,
        category: item.category,
        weight: item.weight,
        variations: item.variations,
        addOns: item.addOns,
        price,
        originalPrice: item.originalPrice,
        appliedOffer: item.appliedOffer,
        quantity,
        total,
      };
    });

    // // Step 1: Order items me se saare Product IDs collect karein
    // const productIds = cart.items.map((item) => item.productId).filter(Boolean);
    // console.log("Product IDs in this order:", productIds);

    // // Step 2: In Products ke Database records se direct Vendor IDs query karein
    // const products = await Product.find({ _id: { $in: productIds } }).select(
    //   "vendorId",
    // );
    // console.log("Products fetched for this order:", products);

    // ==========================================================
    // STEP 1 & 2: COLLECT IDs AND FETCH FROM PRODUCTS, DEALS & CAMPAIGNS
    // ==========================================================
    const itemIds = cart.items.map((item) => item.productId).filter(Boolean);

    // Fetch vendorIds from all possible collections (Products, Deals, Campaigns)
    const [products, deals, campaigns] = await Promise.all([
      Product.find({ _id: { $in: itemIds } }).select("vendorId"),
      Deal.find({ _id: { $in: itemIds } }).select("vendorId"),
      Campaign.find({ _id: { $in: itemIds } }).select("vendorId"), // Agar campaign ka model 'Campaign' hai
    ]);

    // Extract and combine all vendor IDs uniquely
    const extractedVendorIds = [
      ...products.map((p) => p.vendorId?.toString()),
      ...deals.map((d) => d.vendorId?.toString()),
      ...campaigns.map((c) => c.vendorId?.toString()),
      ...cart.items.map((item) => item.vendorId?.toString()), // Direct fallback
    ].filter(Boolean);

    const vendorIds = [...new Set(extractedVendorIds)];

    const hasOnlyGroceryItems =
      formattedItems.length > 0 &&
      formattedItems.every(
        (item) => item.orderFrom === "grocery" || item.orderFrom === "pharmacy",
      );

    // // Step 3: Extract unique Vendor IDs (Duplicates remove ho jayenge)
    // const vendorIds = [
    //   ...new Set(
    //     products.map((product) => product.vendorId?.toString()).filter(Boolean),
    //   ),
    // ];
    // console.log("Unique Vendor IDs for this order:", vendorIds);

    // STEP 4: AUTOMATICALLY GENERATE STOPS FROM VENDOR BRANCHES
    let stops = [];
    if (
      req.body.stops &&
      Array.isArray(req.body.stops) &&
      req.body.stops.length > 0
    ) {
      stops = req.body.stops; // Agar frontend se aa jayein toh override na karein
    } else if (vendorIds.length > 0) {
      // Step A: Fetch Vendors basic info
      const vendors = await Vendor.find({ _id: { $in: vendorIds } });

      // Step B: Fetch corresponding Vendor Branches (e.g. Primary branch or branch matching vendorId)
      // Agar aapke paas request mein branchId hai toh wo use karein, warna vendor ki default/first active branch fetch karein
      const branches = await VendorBranch.find({
        vendorId: { $in: vendorIds },
        isActive: true,
      });

      stops = vendors.map((vendor, index) => {
        // Is vendor ki relevant branch dhoondhein (agar branchId req mein ho ya pehli branch utha lein)
        const matchedBranch =
          branches.find(
            (b) => b.vendorId.toString() === vendor._id.toString(),
          ) || {};

        return {
          stopNumber: index + 1,
          vendorId: vendor._id,
          branchId: matchedBranch._id || null, // Branch ID link kar dein
          logo: vendor.logo || "",
          businessName:
            vendor?.businessName || matchedBranch.branchName || "Branch Name",
          businessType: vendor.businessType || "fast-food",
          // Branch address aur location prioritized honge
          address: matchedBranch.address || vendor.address || "Vendor Address",
          city: matchedBranch.city || vendor.city || "Vendor City",
          country: matchedBranch.country || vendor.country || "Vendor Country",
          location: {
            type: "Point",
            coordinates: matchedBranch.location?.coordinates ||
              vendor.location?.coordinates || [0, 0],
          },
          status: hasOnlyGroceryItems ? "ready" : "pending",
        };
      });
    }

    const savedAddresses = user.addresses.filter(
      (addr) => addr._id == addressId,
    );

    // Format delivery address with GeoJSON fallback
    const formattedAddress = {
      phone: savedAddresses[0]?.phone || user.phone || "",
      address: savedAddresses[0]?.address || user.address || "",
      city: savedAddresses[0]?.city || "Karachi",
      zipCode: savedAddresses[0]?.zipCode || "",
      country: savedAddresses[0]?.country || "Pakistan",
      location: {
        type: "Point",
        coordinates: [
          savedAddresses[0]?.location?.coordinates[0].lat,
          savedAddresses[0]?.location?.coordinates[0].lng,
        ] || [
            savedAddresses[0]?.coordinates[0].lat,
            savedAddresses[0]?.coordinates[0].lng,
          ] || [
            user.location?.coordinates[0].lat,
            user.location?.coordinates[0].lng,
          ] || [0, 0],
      },
    };

    const discount = Number(promoDiscount) || 0;

    // const subtotalWithTax =
    //   (Number(salesAndServiceTaxForUser) / 100) * subtotal;
    // const totalAmount =
    //   subtotal + subtotalWithTax + Number(deliveryFee) - discount;

    // const status = hasOnlyGroceryItems ? "confirmed" : "pending";

    const order = await Order.create({
      orderNumber: "ORD" + Date.now() + Math.floor(Math.random() * 1000),
      userId: req.user.id,
      address: formattedAddress,
      instructions,
      stops: countedStops || stops,
      items: formattedItems,
      paymentMethod,
      paymentStatus: "pending",
      subtotal: Number(subTotal) || subtotal || 0,
      isSurgeApplied,
      surgePercentage,
      surgeAmount,
      surgeReason,
      deliveryFee: Number(deliveryFee) || deliveryFee || 0,
      distanceKm: Number(distanceKm) || distanceKm || 0,
      estimatedTime: estimatedTime || "",
      taxAmountOfUser: Number(taxAmountOfUser) || taxAmountOfUser || 0,
      salesAndServiceTaxForUser:
        Number(salesAndServiceTaxForUser) || salesAndServiceTaxForUser || 0,
      salesAndServiceTaxForRider:
        Number(salesAndServiceTaxForRider) || salesAndServiceTaxForRider || 0,
      deliveryFeeWithTax: Number(deliveryFeeWithTax) || deliveryFeeWithTax || 0,
      taxAmountOfRider: Number(taxAmountOfRider) || taxAmountOfRider || 0,
      riderAmount: Number(riderAmount) || riderAmount || 0,
      promoDiscount: Number(promoDiscount) || promoDiscount || 0,
      totalAmount: Number(totalAmount) || totalAmount || 0,
      currency: "PKR",
      // routingMetrics: {
      //   totalDistanceKm: Number(distanceKm) || distanceKm || 0,
      //   totalEtaMin: estimatedTime || "",
      //   routeGeometry: { type: Object, default: {} },
      // },
      routingMetrics,
      status: hasOnlyGroceryItems ? "ready" : "pending",
      riderId: null,
      isAssigned: false,
    });

    console.log("Order Created:", order);

    // CLEAR CART & NOTIFY SOCKETS
    cart.items = [];
    await cart.save();

    const io = req.app.get("io");
    if (io) {
      io.to(`user:${req.user.id}`).emit("cart_updated", cart);
      io.to("role:admin").emit("adminNewOrder", order);
    }

    // Step 4: Database Notification Save + Socket IO Emit for ALL Vendors
    if (vendorIds.length > 0) {
      const vendorNotifications = vendorIds.map((vId) =>
        sendNotificationToVendor(req.app, {
          vendorId: vId,
          role: "Vendor",
          title: "New Order Received!",
          message: `You have received a new order #${order.orderNumber}.`,
          type: "new_order",
          data: {
            orderId: order._id,
            orderNumber: order.orderNumber,
            totalAmount: order.totalAmount || order.grandTotal,
            itemCount: order.items?.length || 0,
            screenToOpen: "VendorOrderDetails",
          },
          link: `/vendor/orders/${order._id}`,
        }),
      );
      // Parallel Execution: Tamam vendors ko ek sath save aur emit karega
      await Promise.all(vendorNotifications);
    }

    // Agar sirf Grocery items hain toh order direct 'ready' hai — online riders ko notify karein
    if (hasOnlyGroceryItems) {
      const onlineRiders = await User.find({
        role: "rider",
        "riderProfile.isOnline": true,
        isBlocked: false,
        "riderProfile.isBusy": false,
      }).select("_id");

      await Promise.all(
        onlineRiders.map((r) =>
          sendNotification({
            userId: r._id,
            orderId: order._id,
            role: "rider",
            title: "New Order Ready!",
            message: `Order #${order.orderNumber} is ready for pickup. Tap to accept.`,
            type: "ready",
            extraData: {
              orderId: order._id,
              orderNumber: order.orderNumber,
              status: "ready",
              screenToOpen: "AvailableOrdersScreen",
            },
          }),
        ),
      );
    }

    return res.status(201).json({
      success: true,
      message: "Order placed successfully",
      order,
      orderId: order._id,
    });
  } catch (err) {
    console.error("CREATE ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// GET MY ORDERS
// =====================================
exports.getMyOrders = async (req, res) => {
  try {
    const orders = await Order.find({ userId: req.user.id }).sort({
      createdAt: -1,
    });

    return res.status(200).json({
      success: true,
      count: orders.length,
      orders,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// GET SINGLE ORDER
// =====================================
exports.getOrderById = async (req, res) => {
  try {
    const orderDoc = await Order.findById(req.params.id)
      .populate("userId", "name email phone")
      .populate("stops.vendorId", "name logo address contact location");

    if (!orderDoc) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    const productIds = orderDoc.items
      .map((item) => item.productId)
      .filter(Boolean);
    const products = await Product.find({ _id: { $in: productIds } }).select(
      "name price vendorId chefId",
    );

    const restaurantIds = products
      .map((p) => p.vendorId || p.chefId)
      .filter(Boolean);
    const restaurants = await Vendor.find({
      _id: { $in: restaurantIds },
    }).select("businessName logo address businessPhone");

    const productMap = new Map(products.map((p) => [p._id.toString(), p]));
    const restaurantMap = new Map(
      restaurants.map((r) => [r._id.toString(), r]),
    );

    const order = orderDoc.toObject();
    order.items = order.items.map((item) => {
      const product = productMap.get(item.productId?.toString());
      const storeId = product?.vendorId || product?.chefId;
      const vendor = storeId ? restaurantMap.get(storeId.toString()) : null;

      return {
        ...item,
        productDetails: product || null,
        vendorDetails: vendor || null,
      };
    });

    return res.status(200).json({ success: true, order });
  } catch (err) {
    console.error("GET ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// CANCEL ORDER
// =====================================
exports.cancelOrder = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    // Process rider unassignment & float refund if a rider was attached
    if (order.riderId) {
      const rider = await User.findById(order.riderId);

      if (rider) {
        // 1. Refund Float if held and unsettled
        // if (order.riderFloatAmount > 0 && !order.riderFloatSettled) {
        //   const newBalance =
        //     (rider.wallet?.balance || 0) + order.riderFloatAmount;

        //   rider.wallet = rider.wallet || {};
        //   rider.wallet.balance = newBalance; // Safely update balance without wiping subdocument

        //   await WalletTransaction.create({
        //     userId: rider._id,
        //     type: "credit",
        //     amount: order.riderFloatAmount,
        //     reason: `Float refunded — ${order.orderNumber} was cancelled`,
        //     balanceAfter: newBalance,
        //     source: "order_refund",
        //     orderId: order._id,
        //   });

        //   order.riderFloatSettled = true;
        // }

        // 2. Update Rider Availability & Tracking
        if (rider.riderProfile) {
          rider.riderProfile.isBusy = false;
          // rider.riderProfile.riderCanceledOrder = order._id;
        }

        await rider.save();
      }
    }

    // 3. Reset Order State so it can be picked up by another rider
    // order.riderId = null;
    // order.isAssigned = false;
    order.stops.forEach((stop) => {
      if (stop.status === "pending") {
        stop.status = "cancelled";
      }
    });
    order.status = "cancelled";

    await order.save();

    // 2. Get Global Socket IO instance
    const io = req.app.get("io");

    // 3. Emit Sockets directly from Controller!
    // Broadcast to Specific User
    io.to(`user:${order.userId}`).emit("orderStatusUpdated", {
      orderId: order._id,
      status: "cancelled",
      message: "Your order has cancelled.",
    });

    // FCM Push Notification
    for (const stop of order.stops) {
      if (stop.vendorId) {
        await sendNotificationToVendor({
          vendorId: stop.vendorId,
          role: "vendor",
          orderId: order._id,
          type: "cancelled_order",
          title: "Order Cancelled",
          message: `Order #${order.orderNumber} has been cancelled by the customer.`,
          extraData: {
            orderId: order._id,
            orderNumber: order.orderNumber,
            status: "cancelled",
            screenToOpen: "VendorOrderDetails",
          },
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: "Order Cancelled by Customer",
      order,
    });
  } catch (err) {
    console.error("CANCEL ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.cancelRiderOrder = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    const rider = await User.findById(req.user?.id);

    // Check if Rider previously cancelled this order
    const isCancelledByRider = rider.riderProfile?.riderCancelledOrder?.some(
      (orderId) => orderId.toString() === req.params?.id,
    );
    console.log("is Order Cancelled By Rider", isCancelledByRider);

    if (isCancelledByRider) {
      return res.status(400).json({
        success: false,
        message:
          "You have previously cancelled this order and cannot accept it again.",
      });
    }

    if (order.riderId == null) {
      return res
        .status(404)
        .json({ success: false, message: "Accept Order First" });
    }

    // Process rider unassignment & float refund if a rider was attached
    if (order.riderId) {
      // const rider = await User.findById(order.riderId);
      console.log(rider);
      if (rider) {
        // Refund Float if held and unsettled
        // if (order.riderFloatAmount > 0 && !order.riderFloatSettled) {
        //   const newBalance =
        //     (rider.wallet?.balance || 0) + order.riderFloatAmount;

        //   rider.wallet = rider.wallet || {};
        //   rider.wallet.balance = newBalance; // Safely update balance without wiping subdocument

        //   await WalletTransaction.create({
        //     userId: rider._id,
        //     type: "credit",
        //     amount: order.riderFloatAmount,
        //     reason: `Float refunded — ${order.orderNumber} was cancelled`,
        //     balanceAfter: newBalance,
        //     source: "order_refund",
        //     orderId: order._id,
        //   });

        //   order.riderFloatSettled = true;
        // }

        // Update Rider Availability & Tracking
        if (rider.riderProfile) {
          rider.riderProfile.isBusy = false;

          // Ensure array exists and avoid duplicate entries
          if (!rider.riderProfile.riderCancelledOrder) {
            rider.riderProfile.riderCancelledOrder = [];
          }

          const orderIdStr = order._id.toString();
          const alreadyInList = rider.riderProfile?.riderCancelledOrder?.some(
            (id) => id.toString() === orderIdStr,
          );

          if (!alreadyInList) {
            rider.riderProfile?.riderCancelledOrder?.push(order._id);
          }
        }

        await rider.save();
      }
    }

    // 3. Reset Order State so it can be picked up by another rider
    order.riderId = null;
    order.isAssigned = false;
    order.status = "ready";
    await order.save();

    sendNotification(req.app, {
      userId: req.user?.id,
      role: "rider",
      title: "Order Cancelled",
      message: `You have cancelled Order#${order.orderNumber}.`,
      type: "cancelled_order",
      data: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        // totalAmount: order.totalAmount || order.grandTotal,
        // itemCount: order.items?.length || 0,
        screenToOpen: "RiderOrderDetails",
      },
      // link: `/rider/orders/cancel/${order._id}`,
    });

    return res.status(200).json({
      success: true,
      message: "Order Cancelled by Rider",
      order,
    });
  } catch (err) {
    console.error("CANCEL ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};
// =====================================
// CONFIRM ORDER
// =====================================
exports.confirmOrder = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;

    if (!vendorId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized access: Vendor ID missing",
      });
    }

    // 1. Find Order associated with this Vendor
    const vendor = await Vendor.findOne({
      _id: vendorId,
      // status: "pending"
      // "stops.vendorId": vendorId,
    });

    // 1. Find Order associated with this Vendor
    const order = await Order.findOne({
      _id: req.params.id,
      status: "pending",
      // "stops.vendorId": vendorId,
    });

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    if (order.status === "cancelled") {
      return res.status(400).json({
        success: false,
        message: "Cancelled order cannot be confirmed",
      });
    }

    if (order.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: "Only pending orders can be confirmed",
      });
    }

    // 2. Update Vendor Specific Stop Status to 'assigned' or 'confirmed'
    let vendorStopFound = false;
    order.stops.forEach((stop) => {
      if (stop.vendorId && stop.vendorId.toString() === vendorId.toString()) {
        stop.status = "assigned"; // Vendor status updated
        vendorStopFound = true;
      }
    });

    if (!vendorStopFound) {
      return res.status(400).json({
        success: false,
        message: "Vendor stop not matching order stops",
      });
    }

    // 3. Update Overall Order Status to 'confirmed'
    order.status = "confirmed";
    await order.save();
    // vendor.status = "assigned";
    // await vendor.save();

    // 4. Socket IO Real-time Updates
    const io = req.app.get("io");

    if (io) {
      // Broadcast to all active Riders
      io.to("role:rider").emit("newRiderOrderAvailable", order);

      // Broadcast to specific Customer
      io.to(`user:${order.userId}`).emit("orderStatusUpdated", {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: "confirmed",
        vendorStatus: "assigned",
        message: "Your order has been confirmed by the vendor!",
      });
    }

    await sendNotification({
      userId: order.userId,
      orderId: order._id,
      role: "user",
      title: "Order Confirmed & Accepted!",
      message: `Your order #${order.orderNumber} is accepted by ${vendor.businessName}.`,
      type: "order_confirmed",
      extraData: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: "confirmed",
        screenToOpen: "UserOrderDetails",
      },
    });

    return res.status(200).json({
      success: true,
      message: "Order confirmed successfully",
      vendorStatus: "assigned",
      orderStatus: order.status,
      order,
    });
  } catch (err) {
    console.error("CONFIRM ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// READY ORDER
// =====================================
exports.readyOrder = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;

    if (!vendorId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized access: Vendor ID missing",
      });
    }
    // 1. Find Order associated with this Vendor
    const vendor = await Vendor.findOne({
      _id: vendorId,
      // status: "pending"
      // "stops.vendorId": vendorId,
    });

    // 1. Find Order belonging to this Vendor
    const order = await Order.findOne({
      _id: req.params.id,
      // "stops.vendorId": vendorId,
    });

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found for this vendor" });
    }

    if (order.status === "cancelled") {
      return res.status(400).json({
        success: false,
        message: "Cancelled order status cannot be changed to ready",
      });
    }

    // // 2. Update Vendor Specific Stop Status to 'ready'
    let vendorStopFound = false;
    order.stops.forEach((stop) => {
      if (stop.vendorId && stop.vendorId.toString() === vendorId.toString()) {
        stop.status = "ready"; // Vendor level status
        vendorStopFound = true;
      }
    });

    if (!vendorStopFound) {
      return res.status(400).json({
        success: false,
        message: "Vendor stop not matching order stops",
      });
    }

    // 3. Update Main Order Status to 'ready'
    order.status = "ready";
    await order.save();
    // vendor.status = "ready";
    // await vendor.save();

    // 4. Socket IO Real-Time Notifications
    const io = req.app.get("io");

    if (io) {
      // Notify Assigned Rider (if rider is already assigned)
      if (order.riderId || order.riderId) {
        const assignedRiderId = order.riderId || order.riderId;
        io.to(`rider:${assignedRiderId}`).emit("orderReadyForPickup", {
          orderId: order._id,
          orderNumber: order.orderNumber,
          message: "Order is ready for pickup at the vendor!",
        });
      } else {
        // Broadcast to available riders if no rider assigned yet
        io.to("role:rider").emit("newRiderOrderAvailable", order);
      }

      // Notify Customer
      io.to(`user:${order.userId}`).emit("orderStatusUpdated", {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: "ready",
        vendorStatus: "ready",
        message: "Your order is ready for pickup/delivery!",
      });
    }

    // 1. User ko "Order Ready" notification
    await sendNotification({
      userId: order.userId,
      orderId: order._id,
      role: "user",
      title: "Order Ready!",
      message: `Your order #${order.orderNumber} is prepared and ready!`,
      type: "order_ready",
      extraData: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: "ready",
        screenToOpen: "UserOrderDetails",
      },
    });

    // 2. Rider ko notification (Sirf ready par)
    if (order.riderId) {
      await sendNotification({
        userId: order.riderId,
        orderId: order._id,
        role: "rider",
        title: "Order Ready For Pickup",
        message: `Order #${order.orderNumber} is ready. Please pick up order now.`,
        type: "ready_order",
        extraData: {
          orderId: order._id,
          orderNumber: order.orderNumber,
          status: "ready",
          screenToOpen: "RiderOrderDetails",
        },
      });
    } else {
      const onlineRiders = await User.find({
        role: "rider",
        // "riderProfile.isOnline": true,
        isBlocked: false,
        "riderProfile.isBusy": false,
        "riderProfile.riderCancelledOrder": { $ne: order._id },
      }).select("_id");

      await Promise.all(
        onlineRiders.map((r) =>
          sendNotification({
            userId: r._id,
            orderId: order._id,
            role: "rider",
            title: "New Order Ready For Pickup!",
            message: `Order #${order.orderNumber} is ready at the vendor. Tap to accept.`,
            type: "ready_order",
            extraData: {
              orderId: order._id,
              orderNumber: order.orderNumber,
              status: "ready",
              screenToOpen: "AvailableOrdersScreen",
            },
          }),
        ),
      );
    }

    return res.status(200).json({
      success: true,
      message: "Order marked as ready successfully",
      vendorStatus: "ready",
      orderStatus: order.status,
      order,
    });
  } catch (err) {
    console.error("READY ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// CANCEL ORDER BY VENDOR
// =====================================
// exports.cancelOrderByVendor = async (req, res) => {
//   try {
//     const vendorId = req.user?.id || req.user?._id;
//     const cancellationReason = req.body?.reason;

//     if (!vendorId) {
//       return res.status(401).json({
//         success: false,
//         message: "Unauthorized access: Vendor ID missing",
//       });
//     }
//     // 1. Find Order associated with this Vendor
//     const vendor = await Vendor.findOne({
//       _id: vendorId,
//       // status: "pending"
//       // "stops.vendorId": vendorId,
//     });

//     // 1. Find Order belonging to this Vendor
//     const order = await Order.findOne({
//       _id: req.params.id,
//       // "stops.vendorId": vendorId,
//     });

//     if (!order) {
//       return res
//         .status(404)
//         .json({ success: false, message: "Order not found" });
//     }

//     // Check if order is already completed or cancelled
//     if (["delivered", "completed", "cancelled"].includes(order.status)) {
//       return res.status(400).json({
//         success: false,
//         message: `Order cannot be cancelled as it is already ${order.status}`,
//       });
//     }

//     // Update Vendor Stops Status if present
//     // if (Array.isArray(order.stops) && order.stops.length > 0) {
//     //   order.stops.forEach((stop) => {
//     //     if (stop.vendorId && stop.vendorId.toString() === vendorId.toString()) {
//     //       stop.status = "rejected_by_vendor";
//     //     }
//     //   });
//     // }

//     // // 2. Update Vendor Specific Stop Status to 'ready'
//     // let vendorStopFound = false;
//     // order.stops.forEach((stop) => {
//     //   if (stop.vendorId && stop.vendorId.toString() === vendorId.toString()) {
//     //     stop.status = "ready"; // Vendor level status
//     //     vendorStopFound = true;
//     //   }
//     // });

//     // if (!vendorStopFound) {
//     //   return res.status(400).json({
//     //     success: false,
//     //     message: "Vendor stop not matching order stops",
//     //   });
//     // }

//     // Update Overall Order Status & Reason
//     order.status = "cancelled";
//     order.cancellationReason = cancellationReason || "Rejected by vendor";
//     await order.save();
//     vendor.status = "cancelled";
//     await vendor.save();

//     // Socket.IO Real-time Updates
//     const io = req.app.get("io");
//     if (io) {
//       // Notify Customer
//       io.to(`user:${order.userId}`).emit("orderStatusUpdated", {
//         orderId: order._id,
//         orderNumber: order.orderNumber,
//         status: "cancelled",
//         cancellationReason: order.cancellationReason,
//         message: "Your order has been cancelled by the vendor.",
//       });

//       // Notify Rider if assigned
//       const assignedRiderId = order.driverId || order.riderId;
//       if (assignedRiderId) {
//         io.to(`rider:${assignedRiderId}`).emit("orderCancelledByVendor", {
//           orderId: order._id,
//           orderNumber: order.orderNumber,
//           message: "Order assigned to you has been cancelled by vendor.",
//         });
//       }
//     }

//     sendNotification(req.app, {
//       userId: order.userId,
//       role: "user",
//       title: "Order Cancelled!",
//       message: `Order #${order.orderNumber} Cancelled. Reason: ${order.cancellationReason}`,
//       type: "cancelled_order",
//       data: {
//         orderId: order._id,
//         orderNumber: order.orderNumber,
//         totalAmount: order.totalAmount || order.grandTotal,
//         itemCount: order.items?.length || 0,
//         screenToOpen: "UserOrderDetails",
//       },
//       // link: `/user/orders/cancel/${order._id}`,
//     });
//     // Send FCM Push Notification to Customer
//     // const customer = await User.findById(order.userId);
//     // if (customer?.fcmToken) {
//     //   await sendNotification(
//     //     customer.fcmToken,
//     //     "Order Cancelled",
//     //     `Your order #${order.orderNumber} was cancelled by vendor: ${order.cancellationReason}`,
//     //   );
//     // }

//     return res.status(200).json({
//       success: true,
//       message: "Order cancelled successfully",
//       status: order.status,
//       cancellationReason: order.cancellationReason,
//       order,
//     });
//   } catch (err) {
//     console.error("VENDOR CANCEL ORDER ERROR:", err);
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

// =====================================
// CANCEL ORDER BY VENDOR (With Debug Logs)
// =====================================
exports.cancelOrderByVendor = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;
    const cancellationReason = req.body?.reason || "Rejected by vendor";

    if (!vendorId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized access: Vendor ID missing",
      });
    }

    // 1. Fetch Order
    const vendor = await Vendor.findById(req.user.id);
    const order = await Order.findOne({ _id: req.params.id });

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    if (["delivered", "completed", "cancelled"].includes(order.status)) {
      return res.status(400).json({
        success: false,
        message: `Order cannot be cancelled as it is already ${order.status}`,
      });
    }

    const totalStops = Array.isArray(order.stops) ? order.stops.length : 0;

    // Find target vendor's stop
    let targetStop = null;
    if (totalStops > 0) {
      targetStop = order.stops.find(
        (stop) =>
          stop.vendorId && stop.vendorId.toString() === vendorId.toString(),
      );
    }

    if (totalStops > 0 && !targetStop) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Vendor is not associated with this order",
      });
    }

    let isFullOrderCancelled = false;

    // SCENARIO 1: Single Vendor / Single Stop Order
    if (totalStops <= 1) {
      console.log("1 order", totalStops);
      order.status = "cancelled";
      order.cancellationReason = cancellationReason;
      if (targetStop) {
        targetStop.status = "cancelled";
        targetStop.cancellationReason = cancellationReason;
        // order.deliveryFee =
        //   Number(order.deliveryFee) - Number(targetStop.deliveryFee || 0);
        //   order.distanceKm = Number(order.distanceKm) - Number(targetStop.distanceKm || 0);
      }
      isFullOrderCancelled = true;
      console.log("order" , order)
    }
    // SCENARIO 2: Multi-Vendor Order
    else {
      console.log("more order", totalStops);

      const newDeliveryFee =
        Number(order.deliveryFee) - Number(targetStop.deliveryFee || 0);
      const newDistanceKm =
        Number(order.distanceKm) - Number(targetStop.distanceKm || 0);
      const newTaxAmountOfRider =
        (Number(order.salesAndServiceTaxForRider) / 100) * newDeliveryFee;
      const newRiderAmount = newDeliveryFee - newTaxAmountOfRider;

      // 1. Mark target vendor stop as cancelled
      targetStop.status = "cancelled";
      targetStop.cancellationReason = cancellationReason;
      order.deliveryFee = newDeliveryFee >= 0 ? newDeliveryFee : 0;
      order.distanceKm = newDistanceKm >= 0 ? newDistanceKm : 0;
      console.log("Target Stop", targetStop);
      
      // 2. Identify cancelled vendors and their business types
      const cancelledStops = order.stops.filter((stop) =>
        ["cancelled", "rejected_by_vendor"].includes(stop.status),
    );
    
    const cancelledVendorIds = cancelledStops.map((stop) =>
      stop.vendorId.toString(),
  );
  
  // 3. Remove items associated with cancelled vendors/business types
      order.items = order.items.filter((item) => {
        const itemVendorId = item.vendorId ? item.vendorId.toString() : null;
        const itemCategoryRaw = (item.category || item.orderFrom || "")
          .toLowerCase()
          .replace(/[\s-_]/g, "");

        if (itemVendorId) {
          const cancelledVendor = cancelledVendorIds.includes(itemVendorId);
          console.log("Cancelled Vendor",cancelledVendor);
          return !cancelledVendorIds.includes(itemVendorId);
        }

        const matchesCancelledStopType = cancelledStops.some((stop) => {
          const stopType = (stop.businessType || "")
            .toLowerCase()
            .replace(/[\s-_]/g, "");
          if (!stopType) return false;

          if (stopType.includes("grocery") || stopType.includes("mart")) {
            return (
              itemCategoryRaw.includes("grocery") ||
              itemCategoryRaw.includes("mart")
            );
          }
          if (stopType.includes("pharmacy") || stopType.includes("medicine")) {
            return (
              itemCategoryRaw.includes("pharmacy") ||
              itemCategoryRaw.includes("medicine")
            );
          }
          if (stopType.includes("fastfood") || stopType.includes("restaurant")) {
            return (
              itemCategoryRaw.includes("fastfood") ||
              itemCategoryRaw.includes("restaurant") ||
              stopType.includes(itemCategoryRaw)
            );
          }

          return (
            itemCategoryRaw.includes(stopType) ||
            stopType.includes(itemCategoryRaw)
          );
        });

        return !matchesCancelledStopType;
      });

      // 4. Check if ALL stops are cancelled
      const allStopsCancelled = order.stops.every((stop) =>
        ["cancelled", "rejected_by_vendor"].includes(stop.status),
      );

      if (allStopsCancelled || order.items.length === 0) {
        order.status = "cancelled";
        order.cancellationReason =
          cancellationReason || "All vendor stops or items cancelled";
        isFullOrderCancelled = true;
      } else {
        // 5. Recalculate subtotal, user tax, rider fee/tax, and totalAmount accurately
        const recalculatedSubtotal = order.items.reduce(
          (sum, item) => sum + (Number(item.total) || 0),
          0,
        );

        order.subtotal = Number(recalculatedSubtotal.toFixed(2));

        let taxPercent = Number(order.salesAndServiceTaxForUser) || 0;

        if (Number(recalculatedSubtotal) >= 1 && Number(recalculatedSubtotal) <= 1000) {
      taxPercent = 5;
    } else if (Number(recalculatedSubtotal) >= 1001 && Number(recalculatedSubtotal) <= 2000) {
      taxPercent = 4;
    } else {
      taxPercent = 3;
    }
        const newUserTax = Number(
          ((taxPercent / 100) * order.subtotal).toFixed(2),
        );
        order.taxAmountOfUser = newUserTax;

        order.taxAmountOfRider =
          newTaxAmountOfRider >= 0
            ? Number(newTaxAmountOfRider.toFixed(2))
            : Number(order.taxAmountOfRider) || 0;
        order.riderAmount =
          newRiderAmount >= 0
            ? Number(newRiderAmount.toFixed(2))
            : Number(order.riderAmount) || 0;

        const effectiveDeliveryFee =
          newDeliveryFee >= 0 ? newDeliveryFee : Number(order.deliveryFee) || 0;
        const promoDiscount = Number(order.promoDiscount) || 0;

        order.totalAmount = Number(
          (
            order.subtotal +
            effectiveDeliveryFee +
            order.taxAmountOfUser -
            promoDiscount
          ).toFixed(2),
        );

        // 6. GROCERY / MART / PHARMACY AUTO-CONFIRMATION CHECK
        const activeStops = order.stops.filter(
          (stop) => !["cancelled", "rejected_by_vendor"].includes(stop.status),
        );

        const onlyActiveStopsAreGrocery = activeStops.every((stop) => {
          const type = (stop.businessType || "").toLowerCase();
          return (
            type.includes("mart") ||
            type.includes("grocery") ||
            type.includes("medicine") ||
            type.includes("pharmacy")
          );
        });

        const remainingItemsAreGrocery = order.items.every((item) => {
          const cat = (item.orderFrom || item.category || "").toLowerCase();
          return (
            cat.includes("grocery") ||
            cat.includes("mart") ||
            cat.includes("pharmacy") ||
            cat.includes("medicine")
          );
        });

        if (onlyActiveStopsAreGrocery || remainingItemsAreGrocery) {
          order.status = "ready";
        }
        
      }
      console.log("order", order);
    }

    await order.save();

    // Notification Trigger
    await sendNotification({
      userId: order.userId,
      orderId: order._id,
      role: "user",
      title: "Order Cancelled",
      message: isFullOrderCancelled
        ? `Your order #${order.orderNumber} was cancelled by the vendor: ${cancellationReason}`
        : `An item in your order #${order.orderNumber} was cancelled by the vendor.`,
      type: "order_cancelled",
      extraData: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: "cancelled",
        screenToOpen: "UserOrderDetails",
      },
    });

    return res.status(200).json({
      success: true,
      message: isFullOrderCancelled
        ? "Order cancelled successfully"
        : "Vendor stop cancelled successfully",
      status: order.status,
      isFullOrderCancelled,
      order,
    });
  } catch (err) {
    console.error("VENDOR CANCEL ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};
// =====================================
// RAISE ORDER ISSUE BY USER
// =====================================
exports.raiseOrderIssueByUser = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id;
    const { orderId } = req.params;
    const { reason, details, requestedAction } = req.body;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized access: User ID missing",
      });
    }

    if (!reason) {
      return res.status(400).json({
        success: false,
        message: "Issue reason is required",
      });
    }

    // Find Order belonging strictly to this User
    const order = await Order.findOne({ _id: orderId, userId: userId });
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found or does not belong to user",
      });
    }

    // Update Issue Details & Change Status
    order.status = "refund_requested"; // Shifts order to order_issues tab for vendor
    order.issueDetails = {
      reason: reason,
      description: details || "",
      requestedAction: requestedAction || "Refund customer",
      status: "pending",
      createdAt: new Date(),
    };

    await order.save();

    // Find vendor(s) associated with order items to emit Socket event
    const productIds = order.items
      ?.map((item) => item.productId)
      .filter(Boolean);
    const products = await Product.find({ _id: { $in: productIds } }).select(
      "vendorId",
    );
    const vendorIds = [
      ...new Set(
        [
          ...order.stops.map((s) => s.vendorId?.toString()),
          ...order.items.map((i) => i.vendorId?.toString()),
          ...products.map((p) => p.vendorId?.toString()),
        ].filter(Boolean),
      ),
    ];

    // Socket.IO Real-time Updates
    const io = req.app.get("io");
    if (io) {
      // Notify Vendor Portal
      vendorIds.forEach((vId) => {
        io.to(`vendor:${vId}`).emit("orderIssueRaised", {
          orderId: order._id,
          orderNumber: order.orderNumber,
          issueDetails: order.issueDetails,
          message: "Customer raised an issue for this order.",
        });
      });

      // Notify Admin Panel
      io.to("role:admin").emit("newOrderIssueAdmin", {
        orderId: order._id,
        orderNumber: order.orderNumber,
        userId: userId,
        issueDetails: order.issueDetails,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Order issue reported successfully",
      status: order.status,
      issueDetails: order.issueDetails,
      order,
    });
  } catch (err) {
    console.error("RAISE ORDER ISSUE ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// GET ONGOING ORDERS
// =====================================
exports.getOngoingOrders = async (req, res) => {
  try {
    const orders = await Order.find({
      userId: req.user.id,
      status: {
        $in: [
          "confirmed",
          "preparing",
          "arrived_at_vendor",
          "picked_up",
          "ongoing",
          "on_the_way",
          "assigned",
          "ready",
        ],
      },
    })
      .populate("userId", "name email phone")
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json({ success: true, count: orders.length, orders });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================

// GET AVAILABLE ORDERS (Unassigned)

// =====================================

exports.getAvailableOrders = async (req, res) => {
  try {
    const rider = await User.findById(req.user.id).select(
      "riderProfile.riderCancelledOrder",
    );

    if (!rider) {
      return res.status(404).json({
        success: false,

        message: "Rider not found",
      });
    }

    // Get orders cancelled by this rider

    const cancelledOrderIds = (
      rider.riderProfile?.riderCancelledOrder || []
    ).map((id) => new mongoose.Types.ObjectId(id.toString()));

    // FIXED: Moved _id out of status object to query root level

    const allOrders = await Order.find({
      status: {
        $in: ["ready"],
      },

      _id: { $nin: cancelledOrderIds },

      isAssigned: false,
    })

      .populate("userId", "name email phone")

      .populate(
        "stops.vendorId",
        "businessName logo address businessPhone location",
      )

      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,

      count: allOrders.length,

      orders: allOrders,
    });
  } catch (err) {
    console.error("GET AVAILABLE ORDERS ERROR:", err);

    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// ACCEPT ORDER
// =====================================
exports.acceptOrder = async (req, res) => {
  try {
    const order = await Order.findOne({
      _id: req.params.id,
      // status: "confirmed",
      isAssigned: false,
      riderId: null,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order already assigned or not found",
      });
    }

    const rider = await User.findById(req.user.id);
    if (!rider) {
      return res
        .status(404)
        .json({ success: false, message: "Rider not found" });
    }

    // Check for any existing active orders
    const activeOrders = await Order.find({
      riderId: req.user.id,
      status: {
        $in: [
          "preparing",
          "ready",
          "arrived_at_vendor",
          "picked_up",
          "ongoing",
          "on_the_way",
          "confirmed",
          "assigned",
        ],
      },
    });

    // Check if Rider previously cancelled this order
    const isCancelledByRider = rider.riderProfile?.riderCancelledOrder?.some(
      (orderId) => orderId.toString() === req.params.id,
    );

    if (isCancelledByRider) {
      return res.status(400).json({
        success: false,
        message:
          "You have previously cancelled this order and cannot accept it again.",
      });
    }

    if (activeOrders.length > 0) {
      return res.status(400).json({
        success: false,
        message: "Deliver your ongoing order first",
      });
    }

    if ((rider.wallet?.balance || 0) < 2000) {
      return res.status(400).json({
        success: false,
        message: "You have insufficient balance to accept this order",
      });
    }

    // Update Order Details
    order.riderId = rider._id;
    order.isAssigned = true;
    order.acceptedAt = new Date();
    order.status = "assigned";

    // Mark Rider Busy
    if (rider.riderProfile) {
      rider.riderProfile.isBusy = true;
      await rider.save();
    }

    // Link Active Participation Session
    const activeParticipation = await RiderSessionParticipation.findOne({
      riderId: rider._id,
      status: "in_progress",
    });

    if (activeParticipation) {
      order.sessionParticipationId = activeParticipation._id;
    }

    await order.save();

    await sendNotification({
      userId: order.userId,
      orderId: order._id,
      role: "user",
      title: "Rider Assigned!",
      message: `Rider ${rider.name || "Partner"} has accepted your order #${order.orderNumber}.`,
      type: "rider_assigned",
      extraData: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: "assigned",
        riderId: rider._id,
        screenToOpen: "UserOrderDetails",
      },
    });

    // WebSockets Notifications
    const io = req.app.get("io");
    if (io) {
      io.to(`user_${order.userId}`).emit("orderStatusUpdated", {
        orderId: order._id,
        status: order.status,
      });

      io.to(`order_${order._id}`).emit("riderAssignedLive", {
        orderId: order._id,
        status: order.status,
        riderId: order.riderId,
        acceptedAt: order.acceptedAt,
      });
    }

    // FCM Push Notification
    // const customer = await User.findById(order.userId);
    // if (customer?.fcmToken) {
    //   await sendNotification(
    //     customer.fcmToken,
    //     "Order Accepted",
    //     `Rider ${rider.name} has accepted your order #${order.orderNumber}`,
    //     {
    //       riderId: rider._id.toString(),
    //       riderName: rider.name || "",
    //       riderEmail: rider.email || "",
    //       riderPhone: rider.phone || "",
    //     },
    //   );
    // }

    // Notification Trigger
    // await sendNotification({
    //   userId: order.userId,
    //   orderId: order._id,
    //   title: "Your Rider Is On It!",
    //   message: `Rider ${rider.name} has accepted your order #${order.orderNumber}.`,
    //   type: "rider_assigned",
    // });

    // for (const stop of order.stops) {
    //   await sendNotificationToVendor({
    //     vendor: stop.vendorId,
    //     orderId: order._id,
    //     title: "Rider Assigned",
    //     message: `Rider ${rider.name} has accepted your order #${order.orderNumber}.`,
    //     type: "rider_assigned",
    //   });
    // }

    return res.status(200).json({
      success: true,
      message: "Order accepted successfully",
      order,
      rider: {
        id: rider._id,
        name: rider.name,
        email: rider.email,
        phone: rider.phone,
      },
    });
  } catch (err) {
    console.error("ACCEPT ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// GET RIDER ACTIVE ORDERS
// =====================================
exports.getRiderActiveOrders = async (req, res) => {
  try {
    const activeOrders = await Order.find({
      riderId: req.user.id,
      status: {
        $in: [
          "confirmed",
          "preparing",
          "arrived_at_vendor",
          "picked_up",
          "ongoing",
          "on_the_way",
          "assigned",
          "ready",
        ],
      },
    })
      .populate("userId", "name email phone")
      .populate("stops.vendorId", "name address location phone")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      hasActiveOrder: activeOrders.length > 0,
      count: activeOrders.length,
      orders: activeOrders,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// MARK DELIVERED
// =====================================
exports.markDelivered = async (req, res) => {
  try {
    const order = await Order.findOne({
      _id: req.params.id,
      riderId: req.user.id,
    });

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found or unassigned" });
    }

    if (order.status === "delivered") {
      return res
        .status(400)
        .json({ success: false, message: "Order is already delivered" });
    }

    // 1. Fetch Rider
    const rider = await User.findById(req.user.id);
    if (!rider) {
      return res
        .status(404)
        .json({ success: false, message: "Rider not found" });
    }

    if (rider.isBlocked) {
      return res
        .status(403)
        .json({ success: false, message: "Your account is blocked" });
    }

    let bonusAwarded = false;
    let bonusAmount = 0;

    // 2. Process active session participation & check for completed bonus
    const currentParticipation = await RiderSessionParticipation.findOne({
      riderId: rider._id,
      status: "in_progress",
    }).populate("sessionId"); // Populating to access requiredOrders & bonusAmount from target session

    if (currentParticipation) {
      currentParticipation.completedOrders =
        (currentParticipation.completedOrders || 0) + 1;

      if (!currentParticipation.orderIds) {
        currentParticipation.orderIds = [];
      }
      if (!currentParticipation.orderIds.includes(order._id)) {
        currentParticipation.orderIds.push(order._id);
      }

      // Read target goals from session model (or participation model)
      const targetOrders =
        currentParticipation.requiredOrders ||
        currentParticipation.sessionId?.requiredOrders ||
        0;

      const rewardBonus =
        currentParticipation.bonusAmount ||
        currentParticipation.sessionId?.bonusAmount ||
        0;

      // Check if session order goal is met
      if (
        targetOrders > 0 &&
        currentParticipation.completedOrders >= targetOrders
      ) {
        currentParticipation.status = "completed";
        currentParticipation.completedAt = new Date();
        bonusAwarded = true;
        bonusAmount = rewardBonus;

        // Credit rider wallet balance with bonus
        const currentBalance = rider.wallet?.balance || 0;
        const newBalance = currentBalance + rewardBonus;

        rider.wallet = rider.wallet || {};
        rider.wallet.balance = newBalance;

        // Create transaction history record
        await WalletTransaction.create({
          userId: rider._id,
          type: "credit",
          amount: rewardBonus,
          reason: `Bonus reward earned for completing session goal (${currentParticipation.completedOrders}/${targetOrders} orders)`,
          balanceAfter: newBalance,
          source: "session_bonus",
          orderId: order._id,
        });
      }

      await currentParticipation.save();
    }

    // 3. Update Order Status
    order.status = "delivered";
    order.paymentStatus = "paid";
    order.deliveredAt = new Date();
    await order.save();

    // 4. Reset Rider Busy Status
    if (rider.riderProfile) {
      rider.riderProfile.isBusy = false;
    }
    await rider.save();

    // 5. Live Socket Updates
    const io = req.app.get("io");
    if (io) {
      io.to(`order_${order._id}`).emit("orderTrackingStatusLive", {
        orderId: order._id,
        status: order.status,
        updatedAt: new Date(),
      });

      io.to(`user_${order.userId}`).emit("orderStatusUpdated", {
        orderId: order._id,
        status: order.status,
      });

      // Notify rider via socket if bonus was earned
      if (bonusAwarded) {
        io.to(`rider_${rider._id}`).emit("sessionBonusUnlocked", {
          message: `Congratulations! You unlocked a bonus of PKR ${bonusAmount}`,
          bonusAmount,
        });
      }
    }

    // Process Bike Installment deduction/tracking if applicable
    if (typeof processRiderBikeInstallment === "function") {
      await processRiderBikeInstallment(req.user.id);
    }

    return res.status(200).json({
      success: true,
      message: bonusAwarded
        ? `Order delivered & PKR ${bonusAmount} session bonus rewarded!`
        : "Order delivered successfully",
      bonusAwarded,
      bonusAmount,
      order,
    });
  } catch (err) {
    console.error("MARK DELIVERED ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// UPDATE STOP STATUS (Multi-Stop Vendor Tracking)
// =====================================
// exports.updateStopStatus = async (req, res) => {
//   try {
//     const { orderId, stopId } = req.params;
//     const { status } = req.body; // "arrived_at_vendor" | "picked_up"

//     const allowedStopStatuses = ["assigned", "arrived_at_vendor", "picked_up"];
//     if (!allowedStopStatuses.includes(status)) {
//       return res
//         .status(400)
//         .json({ success: false, message: "Invalid stop status" });
//     }

//     const order = await Order.findOneAndUpdate(
//       { _id: orderId, riderId: req.user.id, "stops._id": stopId },
//       { $set: { "stops.$.status": status } },
//       { new: true },
//     );

//     if (!order) {
//       return res
//         .status(404)
//         .json({ success: false, message: "Order or Stop not found" });
//     }

//     const io = req.app.get("io");
//     if (io) {
//       io.to(`order_${order._id}`).emit("stopStatusUpdated", {
//         orderId: order._id,
//         stopId,
//         status,
//       });
//     }

//     return res
//       .status(200)
//       .json({ success: true, message: "Stop status updated", order });
//   } catch (err) {
//     return res.status(500).json({ success: false, message: err.message });
//   }
// };

// =====================================
// UPDATE STOP STATUS & SYNC MAIN STATUS
// =====================================
exports.updateStopStatus = async (req, res) => {
  try {
    const { orderId, stopId } = req.params;
    const { status } = req.body; // "arrived_at_vendor" | "picked_up"

    const allowedStopStatuses = ["assigned", "arrived_at_vendor", "picked_up"];
    if (!allowedStopStatuses.includes(status)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid stop status" });
    }

    // 1. Update the specific stop status
    const order = await Order.findOneAndUpdate(
      { _id: orderId, riderId: req.user.id, "stops._id": stopId },
      {
        $set: {
          "stops.$.status": status,
          status: status, // <-- Syncs main order status with stop status
        },
      },
      { new: true }, // Returns the updated document immediately
    ).populate("stops.vendorId");

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order or Stop not found" });
    }

    // Socket notification
    // Example in orderController.js / updateStopStatus
    const io = req.app.get("io");

    if (io) {
      const updatePayload = {
        orderId: order._id,
        status: order.status,
        stops: order.stops,
        updatedAt: order.updatedAt,
      };

      // 1. Broadcast to Customer, Rider, & Vendor joined to this order
      io.to(`order:${order._id}`).emit("orderTrackingUpdated", updatePayload);

      // 2. Broadcast to Admin Panel (for global live monitoring)
      io.to("role:admin").emit("adminOrderUpdated", updatePayload);
    }

    return res
      .status(200)
      .json({ success: true, message: "Stop status updated", order });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// UPDATE ORDER STATUS
// =====================================
exports.updateOrderStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const io = req.app.get("io");

    const allowedStatuses = [
      "pending",
      "confirmed",
      "on_the_way",
      "assigned",
      "preparing",
      "ready",
      "arrived_at_vendor",
      "picked_up",
      "ongoing",
      "delivered",
      "cancelled",
    ];

    if (!allowedStatuses.includes(status)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid status" });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    order.status = status;

    // Handle payment & rider availability when order is completed
    if (status === "delivered") {
      order.paymentStatus = "paid";

      // Free up rider so auto-accept works for their next order
      if (order.riderId) {
        await User.findByIdAndUpdate(order.riderId, {
          "riderProfile.isBusy": false,
        });
      }
    }

    await order.save();

    // ================= REAL-TIME SOCKET EMISSIONS =================
    if (io) {
      const payload = {
        orderId: order._id,
        status: order.status,
        stops: order.stops,
        paymentStatus: order.paymentStatus,
        updatedAt: order.updatedAt,
      };

      // 1. Direct notify customer
      io.to(`user:${order.userId}`).emit("orderStatusUpdated", payload);

      // 2. Broadcast to specific order room (Customer, Vendor, & Rider active view)
      io.to(`order:${order._id}`).emit("orderTrackingUpdated", payload);

      // 3. Broadcast to Admin Panel dashboard live tracker
      io.to("role:admin").emit("adminOrderUpdated", payload);
    }

    // ================= PUSH NOTIFICATIONS =================
    if (status === "picked_up") {
      await sendNotification({
        userId: order.userId,
        orderId: order._id,
        role: "user",
        title: "Order Picked Up!",
        message: `Your order #${order.orderNumber} has been picked up and is on the way!`,
        type: "picked_up",
        extraData: {
          orderId: order._id,
          orderNumber: order.orderNumber,
          status: "picked_up",
          screenToOpen: "UserOrderDetails",
        },
      });
    }

    return res
      .status(200)
      .json({ success: true, message: "Status updated successfully", order });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// HANDLE ORDER DISPATCH & AUTO-ACCEPT
// =====================================
exports.handleOrderAssignment = async (req, res) => {
  try {
    const { orderId } = req.body;
    const io = req.app.get("io");

    const order = await Order.findById(orderId);
    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    // 1. Get vendor/pickup coordinates for proximity matching
    const vendorCoords = order.stops[0]?.location?.coordinates ||
      order.address?.location?.coordinates || [0, 0];

    // 2. Find nearest online rider who HAS enabled autoAcceptOrders AND is NOT busy
    const candidateRider = await User.findOne({
      role: "rider",
      isBlocked: false,
      "riderProfile.isOnline": true,
      "riderProfile.autoAcceptOrders": true,
      "riderProfile.isBusy": false, // Checks if rider is currently ongoing/active on another order
      "location.coordinates": {
        $near: {
          $geometry: { type: "Point", coordinates: vendorCoords },
          $maxDistance: 10000, // 10 km radius
        },
      },
    });

    if (candidateRider) {
      // 3. Assign order directly to this rider
      order.riderId = candidateRider._id;
      order.isAssigned = true;
      order.acceptedAt = new Date();
      order.status = "on_the_way";
      await order.save();

      // Mark rider busy so they don't get assigned another active order
      if (!candidateRider.riderProfile) candidateRider.riderProfile = {};
      candidateRider.riderProfile.isBusy = true;
      await candidateRider.save();

      // Check active bonus session participation and increment completed count
      const activeParticipation = await RiderSessionParticipation.findOne({
        riderId: candidateRider._id,
        status: "in_progress",
      });

      if (activeParticipation) {
        activeParticipation.completedOrders =
          (activeParticipation.completedOrders || 0) + 1;
        order.sessionParticipationId = activeParticipation._id;
        await activeParticipation.save();
        await order.save();
      }

      // Live Socket Emissions
      if (io) {
        io.to(`user_${candidateRider._id}`).emit("order:autoAccepted", order);
        io.to(`user_${order.userId}`).emit("orderStatusUpdated", {
          orderId: order._id,
          status: order.status,
        });
        io.to(`order_${order._id}`).emit("riderAssignedLive", {
          orderId: order._id,
          status: order.status,
          riderId: order.riderId,
          acceptedAt: order.acceptedAt,
        });
      }

      return res.status(200).json({
        success: true,
        message: "Order auto-accepted by eligible rider",
        order,
        assignedRider: candidateRider._id,
      });
    }

    // 4. Fallback: Broadcast to all online riders for manual acceptance
    if (io) {
      io.to("role:riders").emit("order:newAvailable", order);
    }

    return res.status(200).json({
      success: true,
      message: "No auto-accept rider found. Broadcasted to available riders.",
      order,
    });
  } catch (err) {
    console.error("ORDER ASSIGNMENT ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// TOGGLE AUTO-ACCEPT
// =====================================
exports.toggleAutoAccept = async (req, res) => {
  try {
    const rider = await User.findOne({ _id: req.user.id, role: "rider" });
    if (!rider) {
      return res
        .status(404)
        .json({ success: false, message: "Rider not found." });
    }

    const currentValue = rider.riderProfile?.autoAcceptOrders ?? false;
    if (!rider.riderProfile) rider.riderProfile = {};
    rider.riderProfile.autoAcceptOrders = !currentValue;

    await rider.save();

    return res.status(200).json({
      success: true,
      message: `Auto accept orders has been ${rider.riderProfile.autoAcceptOrders ? "enabled" : "disabled"}.`,
      autoAcceptOrders: rider.riderProfile.autoAcceptOrders,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// GET RIDER ORDERS
// =====================================
exports.getRiderOrders = async (req, res) => {
  try {
    const orders = await Order.find({ riderId: req.user.id })
      .populate("userId", "name email phone")
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json({ success: true, count: orders.length, orders });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// GET ALL ORDERS (ADMIN)
// =====================================
exports.getAllOrders = async (req, res) => {
  try {
    const { status, search, page, limit } = req.query;
    const filter = {};

    if (status && status !== "all") {
      filter.status = status;
    }

    if (search && search.trim() !== "") {
      const searchRegex = new RegExp(search.trim(), "i");
      filter.$or = [
        { orderNumber: searchRegex },
        { "address.phone": searchRegex },
        { "address.address": searchRegex },
        { "address.city": searchRegex },
        { "items.name": searchRegex },
        { "items.category": searchRegex },
      ];
    }

    const shouldPaginate = page !== undefined || limit !== undefined;
    if (shouldPaginate) {
      const pageNum = Math.max(parseInt(page, 10) || 1, 1);
      const limitNum = Math.max(parseInt(limit, 10) || 10, 1);
      const skip = (pageNum - 1) * limitNum;

      const [orders, total] = await Promise.all([
        Order.find(filter)
          .populate("userId", "name email phone")
          .populate("riderId", "name phone")
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum),
        Order.countDocuments(filter),
      ]);

      return res.json({
        success: true,
        count: orders.length,
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum) || 1,
        orders,
      });
    }

    const orders = await Order.find(filter)
      .populate("userId", "name email phone")
      .populate("riderId", "name phone")
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      count: orders.length,
      total: orders.length,
      page: 1,
      totalPages: 1,
      orders,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// GET ORDER DETAILS
// =====================================
exports.getOrderDetails = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .populate("userId", "name email phone")
      .populate("riderId", "name email phone");

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    return res.status(200).json({
      success: true,
      order: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        customer: order.userId,
        rider: order.riderId
          ? {
              ...order.riderId.toObject(),
              assignedAt: order.acceptedAt,
            }
          : null,
        address: order.address,
        stops: order.stops,
        items: order.items,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        distanceKm: order.distanceKm,
        estimatedTime: order.estimatedTime,
        salesAndServiceTaxForUser: order.salesAndServiceTaxForUser,
        salesAndServiceTaxForRider: order.salesAndServiceTaxForRider,
        taxAmountOfUser: order.taxAmountOfUser,
        taxAmountOfRider: order.taxAmountOfRider,
        riderAmount: order.riderAmount,
        promoDiscount: order.promoDiscount,
        totalAmount: order.totalAmount,
        currency: order.currency || "PKR",
        user: order.userId
          ? {
              id: order.userId._id,
              name: order.userId.name || "N/A",
              phone: order.userId.phone || "N/A",
              email: order.userId.email || "N/A",
            }
          : null,
        status: order.status,
        isAssigned: order.isAssigned,
        // routingMetrics: order.routingMetrics,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        acceptedAt: order.acceptedAt,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// REORDER
// =====================================
exports.reorder = async (req, res) => {
  console.log(
    "REORDER REQUEST RECEIVED:",
    req.params.id,
    "by user:",
    req.user.id,
  );
  try {
    const oldOrder = await Order.findOne({
      _id: req.params.id,
      userId: req.user.id,
    });

    if (!oldOrder) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    if (!oldOrder.items || oldOrder.items.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Order has no items to reorder" });
    }

    // A past deal may be over, or a new one may apply
    const oldItems = oldOrder.toObject().items;
    await repriceItems(oldItems);

    // Process items & subtotal with all necessary fields (variations, addOns, orderFrom, etc.)
    let subtotal = 0;
    const formattedItems = oldItems.map((item) => {
      const price = Number(item.price) || 0;
      const quantity = Number(item.quantity) || 1;
      const total = price * quantity;
      subtotal += total;

      return {
        productId: item.productId.toString(),
        name: item.name,
        type: item.type,
        orderFrom: item.orderFrom || "fast-food",
        image: item.image,
        category: item.category,
        weight: item.weight,
        variations: item.variations || [],
        addOns: item.addOns || [],
        price,
        discountPrice: item.discountPrice || 0,
        originalPrice: item.originalPrice || 0,
        appliedOffer: item.appliedOffer,
        quantity,
        total,
      };
    });

    // Extract item IDs to fetch vendor IDs from Products, Deals, and Campaigns
    const itemIds = formattedItems
      .map((item) => item.productId)
      .filter(Boolean);

    if (itemIds.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Items not available" });
    }

    const [products, deals, campaigns] = await Promise.all([
      Product.find({ _id: { $in: itemIds } }).select("vendorId"),
      Deal.find({ _id: { $in: itemIds } }).select("vendorId"),
      Campaign.find({ _id: { $in: itemIds } }).select("vendorId"),
    ]);

    const foundItemsCount = products.length + deals.length + campaigns.length;
    if (foundItemsCount === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Items not available" });
    }

    // Extract and combine all vendor IDs uniquely
    const extractedVendorIds = [
      ...products.map((p) => p.vendorId?.toString()),
      ...deals.map((d) => d.vendorId?.toString()),
      ...campaigns.map((c) => c.vendorId?.toString()),
      ...formattedItems.map((item) => item.vendorId?.toString()),
      ...(oldOrder.stops || []).map((stop) => stop.vendorId?.toString()),
    ].filter(Boolean);

    const vendorIds = [...new Set(extractedVendorIds)];

    if (vendorIds.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Vendor not available" });
    }

    const hasOnlyGroceryItems =
      formattedItems.length > 0 &&
      formattedItems.every(
        (item) => item.orderFrom === "grocery" || item.orderFrom === "pharmacy",
      );

    // Automatically generate stops from vendor branches
    let stops = [];
    if (vendorIds.length > 0) {
      const vendors = await Vendor.find({ _id: { $in: vendorIds } });
      const branches = await VendorBranch.find({
        vendorId: { $in: vendorIds },
        isActive: true,
      });

      stops = vendors.map((vendor, index) => {
        const matchedBranch =
          branches.find(
            (b) => b.vendorId.toString() === vendor._id.toString(),
          ) || {};

        return {
          stopNumber: index + 1,
          vendorId: vendor._id,
          branchId: matchedBranch._id || null,
          logo: vendor.logo || "",
          businessName:
            vendor?.businessName || matchedBranch.branchName || "Branch Name",
          businessType: vendor.businessType || "fast-food",
          address: matchedBranch.address || vendor.address || "Vendor Address",
          city: matchedBranch.city || vendor.city || "Vendor City",
          country: matchedBranch.country || vendor.country || "Vendor Country",
          location: {
            type: "Point",
            coordinates: matchedBranch.location?.coordinates ||
              vendor.location?.coordinates || [0, 0],
          },
          status: hasOnlyGroceryItems ? "ready" : "pending",
        };
      });
    } else {
      stops = oldOrder.stops || [];
    }

    const deliveryFee = Number(oldOrder.deliveryFee) || 200;
    const salesAndServiceTaxForUser =
      Number(oldOrder.salesAndServiceTaxForUser) || 5;
    const promoDiscount = Number(oldOrder.promoDiscount) || 0;
    const instructions = oldOrder.instructions || "";
    const routingMetrics = oldOrder.routingMetrics || {
      totalDistanceKm: 0,
      totalEtaMin: 0,
    };

    const subtotalWithTax = (salesAndServiceTaxForUser / 100) * subtotal;
    const totalAmount =
      subtotal + subtotalWithTax + deliveryFee - promoDiscount;

    const newOrder = await Order.create({
      // orderNumber: "ORD" + Date.now() + Math.floor(Math.random() * 1000),
      //       userId: req.user.id,
      //       address: formattedAddress,
      //       instructions,
      //       stops,
      //       items: formattedItems,
      //       paymentMethod,
      //       paymentStatus: "pending",
      //       subtotal: Number(subTotal) || subtotal || 0,
      //       deliveryFee: Number(deliveryFee) || deliveryFee || 0,
      //       distanceKm: Number(distanceKm) || distanceKm || 0,
      //       estimatedTime: estimatedTime || "",
      //       taxAmountOfUser : Number(taxAmountOfUser) || taxAmountOfUser || 0,
      //       salesAndServiceTaxForUser: Number(salesAndServiceTaxForUser) || salesAndServiceTaxForUser || 0,
      //       salesAndServiceTaxForRider: Number(salesAndServiceTaxForRider) || salesAndServiceTaxForRider || 0,
      //       deliveryFeeWithTax: Number(deliveryFeeWithTax) || deliveryFeeWithTax || 0,
      //       taxAmountOfRider: Number(taxAmountOfRider) || taxAmountOfRider || 0,
      //       riderAmount: Number(riderAmount) || riderAmount || 0,
      //       promoDiscount: Number(promoDiscount) || promoDiscount || 0,
      //       totalAmount: Number(totalAmount) || totalAmount || 0,
      //       currency: "PKR",
      //       // routingMetrics: {
      //       //   totalDistanceKm: Number(distanceKm) || distanceKm || 0,
      //       //   totalEtaMin: estimatedTime || "",
      //       //   routeGeometry: { type: Object, default: {} },
      //       // },
      //       routingMetrics,
      //       status: hasOnlyGroceryItems ? "ready" : "pending",
      //       riderId: null,
      //       isAssigned: false,

      orderNumber: "ORD" + Date.now() + Math.floor(Math.random() * 1000),
      userId: req.user.id,
      address: oldOrder.address,
      stops,
      items: formattedItems,
      paymentMethod: oldOrder.paymentMethod || "cash_on_delivery",
      paymentStatus: "pending",
      subtotal,
      deliveryFee,
      salesAndServiceTaxForUser,
      instructions,
      promoDiscount,
      totalAmount,
      routingMetrics,
      status: hasOnlyGroceryItems ? "ready" : "pending",
      riderId: null,
      isAssigned: false,
    });

    // Notify Admin and Vendors via Socket and Database Notifications
    const io = req.app.get("io");
    if (io) {
      io.to("role:admin").emit("adminNewOrder", newOrder);
    }

    if (vendorIds.length > 0) {
      const vendorNotifications = vendorIds.map((vId) =>
        sendNotificationToVendor(req.app, {
          vendorId: vId,
          role: "Vendor",
          title: "New Order Received!",
          message: `You have received a new order #${newOrder.orderNumber}.`,
          type: "new_order",
          data: {
            orderId: newOrder._id,
            orderNumber: newOrder.orderNumber,
            totalAmount: newOrder.totalAmount,
            itemCount: newOrder.items?.length || 0,
            screenToOpen: "VendorOrderDetails",
          },
          link: `/vendor/orders/${newOrder._id}`,
        }),
      );
      await Promise.all(vendorNotifications);
    }

    return res.status(201).json({
      success: true,
      message: "Reorder created successfully",
      order: newOrder,
      orderId: newOrder._id,
    });
  } catch (err) {
    console.error("REORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =====================================
// TRACK ORDER
// =====================================
exports.trackOrder = async (req, res) => {
  try {
    // Force a fresh database fetch without lean caching
    const order = await Order.findById(req.params.id)
      .populate("riderId", "name phone location")
      .populate("stops.vendorId", "businessName address location contact")
      .populate("userId", "name email phone");

    const productIds = order?.items?.map((item) => item.productId) || [];
    productIds.forEach((productId) => {
      if (!mongoose.Types.ObjectId.isValid(productId)) {
        console.warn(`Invalid productId detected: ${productId}`);
      }
    });

    const products = await Product.find({ _id: { $in: productIds } }).select(
      "vendorId",
    );
    // const vendors = await Vendor.find({
    //   _id: { $in: products.map((p) => p.vendorId) },
    // }).select("businessName logo address contact location status");
    // const vendorBranches = await VendorBranch.find({
    //   vendorId: { $in: products.map((p) => p.vendorId) },
    // }).select("address area isRushMode city country phone location status");

    const uniqueVendorIds = [
      ...new Set(products.map((p) => p.vendorId?.toString()).filter(Boolean)),
    ];

    const vendors = await Vendor.find({
      _id: { $in: uniqueVendorIds },
    }).select("businessName logo address contact location status");

    const vendorBranches = await VendorBranch.find({
      vendorId: { $in: uniqueVendorIds },
    }).select(
      "vendorId address area isRushMode city country phone location status",
    );

    const vendorsWithBranches = vendors.map((vendor) => {
      const branches = vendorBranches.filter(
        (branch) => branch.vendorId.toString() === vendor._id.toString(),
      );

      return {
        ...vendor.toObject(),
        branches,
        address:
          vendor.address ||
          branches.find((branch) => branch.address)?.address ||
          "",
      };
    });

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "Order not found" });
    }

    return res.status(200).json({
      success: true,
      tracking: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: order.status, // Main order status
        address: order.address,
        stops: order.stops, // <-- Contains vendor details & updated stop statuses
        items: order.items,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        distanceKm: order.distanceKm,
        estimatedTime: order.estimatedTime,
        salesAndServiceTaxForUser: order.salesAndServiceTaxForUser,
        salesAndServiceTaxForRider: order.salesAndServiceTaxForRider,
        taxAmountOfUser: order.taxAmountOfUser,
        taxAmountOfRider: order.taxAmountOfRider,
        riderAmount: order.riderAmount,
        promoDiscount: order.promoDiscount,
        totalAmount: order.totalAmount,
        currency: order.currency || "PKR",

        // Clean User Details Object
        user: order.userId
          ? {
              id: order.userId._id,
              name: order.userId.name || "N/A",
              phone: order.userId.phone || "N/A",
              email: order.userId.email || "N/A",
            }
          : null,

        // Rider Details Object
        rider: order.riderId
          ? {
              id: order.riderId._id,
              name: order.riderId.name || "N/A",
              phone: order.riderId.phone || "N/A",
              location: order.riderId.location || null,
            }
          : null,

        // Rider Details Object
        vendors: vendors.length > 0 ? vendorsWithBranches : [],

        // routingMetrics: order.routingMetrics,
        timeline: {
          orderPlaced: order.createdAt,
          riderAssigned: order.acceptedAt,
          updatedAt: order.updatedAt,
        },
      },
    });
  } catch (err) {
    console.error("TRACK ORDER ERROR:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ================================
// Vendor's Orders
// ================================

// =====================================
// Vendor Incoming / Active Orders Detail
// =====================================
exports.getVendorOrders = async (req, res) => {
  try {
    const vendorId = req.user?.id || req.user?._id;
    const { status = "pending" } = req.query;

    if (!vendorId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized access: Vendor ID missing",
      });
    }

    const formattedDate = (date) => {
      const getFormattedDate = new Date(date).toLocaleString("en-PK", {
        timeZone: "Asia/Karachi",
        dateStyle: "medium",
        timeStyle: "short",
      });

      return getFormattedDate;
    };

    const mongoose = require("mongoose");
    const targetVendorObjectId = new mongoose.Types.ObjectId(vendorId);

    // Tab Status Mapping
    const tabStatusMap = {
      pending: ["pending"],
      preparing: ["confirmed", "preparing", "assigned"],
      ready: ["ready", "arrived_at_vendor", "on_the_way"],
      complete: ["delivered", "completed"],
      cancelled: ["cancelled", "rejected_by_vendor", "cancelled_by_user"],
      order_issues: ["refund_requested", "disputed", "complaint_raised"],
    };
    console.log("Tab Status Map", tabStatusMap[status]);

    const targetStatuses = tabStatusMap[status] || tabStatusMap.pending;

    console.log("Target Status", targetStatuses);

    //DUAL MATCH EXPRESSION: Check Vendor Stop status first, fallback to Order status
    const statusMatchExpr = {
      $expr: {
        $let: {
          vars: {
            matchingStops: {
              $filter: {
                input: { $ifNull: ["$stops", []] },
                as: "stop",
                cond: { $eq: ["$$stop.vendorId", targetVendorObjectId] },
              },
            },
          },
          in: {
            $cond: {
              if: { $gt: [{ $size: "$$matchingStops" }, 0] },
              // Agar vendor stop mil jaye, toh stop ka status check karo
              then: {
                $in: [
                  { $arrayElemAt: ["$$matchingStops.status", 0] },
                  targetStatuses,
                ],
              },
              // Warna main order ka status check karo (Fallback)
              else: { $in: ["$status", targetStatuses] },
            },
          },
        },
      },
    };

    console.log("Status Matched Expr", statusMatchExpr.$expr.$let.vars.matchingStops, statusMatchExpr.$expr.$let.in);

    // 1. Aggregation Pipeline: Filter Orders & Items strictly for Current Vendor
    const activeOrders = await Order.aggregate([
      // Stage A: Dual Match (Stop Status vs Order Status)
      { $match: statusMatchExpr },

      // Stage B: Unwind items array to inspect vendor ownership
      { $unwind: "$items" },

      // Stage C: Join with 'products' collection
      {
        $lookup: {
          from: "products",
          localField: "items.productId",
          foreignField: "_id",
          as: "productDetails",
        },
      },
      {
        $unwind: {
          path: "$productDetails",
          preserveNullAndEmptyArrays: true,
        },
      },

      // Stage D: Join with 'deals' collection
      {
        $lookup: {
          from: "deals",
          let: { prodId: "$items.productId", dId: "$items.dealId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $eq: ["$_id", "$$dId"] },
                    { $eq: ["$_id", "$$prodId"] },
                  ],
                },
              },
            },
          ],
          as: "dealDetails",
        },
      },

        // Stage D: Join with 'campaigns' collection
      {
        $lookup: {
          from: "campaigns",
          let: { prodId: "$items.productId", cId: "$items.campaignId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $eq: ["$_id", "$$cId"] },
                    { $eq: ["$_id", "$$prodId"] },
                  ],
                },
              },
            },
          ],
          as: "campaignDetails",
        },
      },
      {
        $unwind: {
          path: "$campaignDetails",
          preserveNullAndEmptyArrays: true,
        },
      },

      // Stage E: Strictly match items that belong to THIS Vendor
      {
        $match: {
          $or: [
            { "items.vendorId": targetVendorObjectId },
            { "productDetails.vendorId": targetVendorObjectId },
            { "dealDetails.vendorId": targetVendorObjectId },
            { "campaignlDetails.vendorId": targetVendorObjectId },
            { "stops.vendorId": targetVendorObjectId },
          ],
        },
      },

      // Stage F: Group back into Order Object with ONLY matched vendor items
      {
        $group: {
          _id: "$_id",
          orderNumber: { $first: "$orderNumber" },
          createdAt: { $first: "$createdAt" },
          updatedAt: { $first: "$updatedAt" },
          deliveryFee: { $first: "$deliveryFee" },
          paymentStatus: { $first: "$paymentStatus" },
          allergyWarning: { $first: "$allergyWarning" },
          instructions: { $first: "$instructions" },
          status: { $first: "$status" },
          riderId: { $first: "$riderId" },
          userId: { $first: "$userId" },
          cancellationReason: { $first: "$cancellationReason" },
          issueDetails: { $first: "$issueDetails" },
          stops: { $first: "$stops" },
          items: {
            $push: {
              $mergeObjects: [
                "$items",
                {
                  vendorId: {
                    $ifNull: [
                      "$items.vendorId",
                      "$productDetails.vendorId",
                      "$dealDetails.vendorId",
                    ],
                  },
                },
              ],
            },
          },
        },
      },

      // Stage G: Sort by Latest Orders First
      { $sort: { createdAt: -1, updatedAt: -1 } },
    ]);

    console.log("active Orders", activeOrders)

    // Populate user and rider details
    await Order.populate(activeOrders, [
      { path: "riderId", select: "fullName name phone avatar rating" },
      { path: "userId", select: "fullName name" },
    ]);

    // 2. Tab Counts Aggregation Pipeline
    // 2. Tab Counts Aggregation Pipeline (Matches stop status first, fallback to order status)
    const countPipeline = await Order.aggregate([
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
        $unwind: {
          path: "$productDetails",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "deals",
          let: { prodId: "$items.productId", dId: "$items.dealId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $eq: ["$_id", "$$dId"] },
                    { $eq: ["$_id", "$$prodId"] },
                  ],
                },
              },
            },
          ],
          as: "dealDetails",
        },
      },
      {
        $unwind: {
          path: "$dealDetails",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "campaigns",
          let: { prodId: "$items.productId", cId: "$items.campaignId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $eq: ["$_id", "$$cId"] },
                    { $eq: ["$_id", "$$prodId"] },
                  ],
                },
              },
            },
          ],
          as: "campaignDetails",
        },
      },
      {
        $unwind: {
          path: "$campaignDetails",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $match: {
          $or: [
            { "items.vendorId": targetVendorObjectId },
            { "productDetails.vendorId": targetVendorObjectId },
            { "dealDetails.vendorId": targetVendorObjectId },
            { "campaignDetails.vendorId": targetVendorObjectId },
          ],
        },
      },
      {
        $group: {
          _id: "$_id",
          status: { $first: "$status" },
          stops: { $first: "$stops" },
        },
      },
      {
        $addFields: {
          effectiveStatus: {
            $let: {
              vars: {
                matchingStops: {
                  $filter: {
                    input: { $ifNull: ["$stops", []] },
                    as: "stop",
                    cond: { $eq: ["$$stop.vendorId", targetVendorObjectId] },
                  },
                },
              },
              in: {
                $cond: {
                  if: { $gt: [{ $size: "$$matchingStops" }, 0] },
                  then: { $arrayElemAt: ["$$matchingStops.status", 0] },
                  else: "$status",
                },
              },
            },
          },
        },
      },
      {
        $group: {
          _id: "$effectiveStatus",
          count: { $sum: 1 },
        },
      },
    ]);

    const counts = {
      pending: 0,
      preparing: 0,
      ready: 0,
      complete: 0,
      cancelled: 0,
      order_issues: 0,
    };

    countPipeline.forEach((item) => {
      for (const [tabKey, statuses] of Object.entries(tabStatusMap)) {
        if (statuses.includes(item._id)) {
          counts[tabKey] += item.count;
        }
      }
    });

    // 3. Format Final JSON Response
    const formattedOrders = activeOrders.map((order) => {
      const dateObj = new Date(order.createdAt);
      const formattedDate =
        dateObj.toLocaleDateString("en-PK", {
          day: "2-digit",
          month: "2-digit",
          year: "2-digit",
        }) +
        " at " +
        dateObj
          .toLocaleTimeString("en-PK", {
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
          })
          .toLowerCase();

      const vendorOnlyItems = order.items.filter((item) => {
        if (!item.vendorId) return true;
        return item.vendorId.toString() === targetVendorObjectId.toString();
      });

      const vendorSubtotal = vendorOnlyItems.reduce((acc, item) => {
        const itemPrice = item.total || item.price * item.quantity || 0;
        return acc + itemPrice;
      }, 0);

      const vendorStop = Array.isArray(order.stops)
        ? order.stops.find(
            (stop) =>
              stop.vendorId &&
              stop.vendorId.toString() === targetVendorObjectId.toString(),
          )
        : null;

      return {
        _id: order._id,
        orderNumber: order.orderNumber,
        placedAt: formattedDate,
        deliveryType:
          order.deliveryFee === 0 ? "Free" : `${order.deliveryFee} PKR`,
        isFreeDelivery: order.deliveryFee === 0,
        paymentStatus: order.paymentStatus || "Paid",
        allergyAlert: order.allergyWarning || null,
        customerNote: order.instructions || "",
        stops: order.stops || [],

        items: vendorOnlyItems.map((item) => ({
          itemId: item.productId || item.dealId || item._id,
          type: item.category || "product",
          image: item.image || "",
          weight: item.weight,
          quantity: item.quantity,
          name: item.name || item.title || item.customItemName,
          note: item.note || item.instructions || "",
          price: item.price,
          total: item.total || item.price * item.quantity,
          formattedPrice: `${item.total || item.price * item.quantity} PKR`,
          variations: item.variations || item.allowedVariations || [],
          addOns: item.addOns || item.allowedAddOns || [],
        })),

        subtotal: vendorSubtotal,
        deliveryFee: order.deliveryFee || 0,
        totalAmount: vendorSubtotal,
        formattedTotal: `${vendorSubtotal.toLocaleString()} PKR`,

        status: order.status || vendorStop?.status,

        rider: order.riderId
          ? {
              id: order.riderId._id,
              name: order.riderId.fullName || order.riderId.name,
              rating: order.riderId.rating || 4.8,
              phone: order.riderId.phone,
            }
          : null,

        cancellationReason: order.cancellationReason,

        issue: {
          customerName:
            order.userId?.fullName || order.userId?.name || "Customer",
          complainText: order.issueDetails?.reason,
          refundStatus: order.issueDetails?.status,
        },
      };
    });

    return res.status(200).json({
      success: true,
      activeTab: status,
      counts,
      orders: formattedOrders,
    });
  } catch (err) {
    console.error("GET VENDOR ORDERS TAB ERROR:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};
