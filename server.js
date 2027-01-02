// require("dotenv").config();
const express = require("express");
const cors = require("cors");
const http = require("http");
const path = require("path");
const wishlistRoutes = require("./routes/wishlistRoutes");
const feedbackRoutes = require("./routes/feedbackRoutes");
const chatRoutes = require("./routes/chatRoutes");
const connectDB = require("./config/db");
require("./config/firebase");
const orderRoutes = require("./routes/orderRoutes");
const restaurantRoutes = require("./routes/restaurantRoutes");
const couponRoutes = require("./routes/couponRoutes");
const campaignRoutes = require("./routes/campaignRoutes");
const financeRoutes = require("./routes/financeRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const foodCategoryRoutes = require("./routes/foodCategoryRoutes");
const homeChefRoutes = require("./routes/homeChefRoutes");
const AdminSettings = require("./models/AdminSettings");
const os = require("os");
require("./config/firebase");

//  SOCKET
const { initSocket } = require("./socket");

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);

// const trackingSocket = require("./socket/trackingSocket");

const dns = require("node:dns");
dns.setServers(["1.1.1.1", "8.8.8.8"]);

require("dotenv").config();

// ================= DB =================
connectDB();

// ================= MIDDLEWARE =================
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Global Hard-No-Cache Middleware (Vercel Edge & Browser Caching Fix)
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");
  next();
});

const effectiveUploadDir =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join(os.tmpdir(), "uploads")
    : path.join(__dirname, "uploads");

app.use("/uploads", express.static(effectiveUploadDir));

//  static uploads
// app.use("/uploads", express.static(path.join(__dirname, "uploads")));

const API_PREFIX_V1 = "/api/v1";

// ================= ROUTES =================
app.use("/api/config", require("./routes/appConfigRoutes"));
app.use("/api/vendors", require("./routes/vendorRoutes"));
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/products", require("./routes/productRoutes"));
app.use("/api/main-category", categoryRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/quick-orders", require("./routes/quickOrderRoutes"));
app.use("/api/cart", require("./routes/cartRoutes"));
app.use("/api/location", require("./routes/locationRoutes"));

// ================= VENDORS =================

// ================= RIDERS =================
app.use("/api/admin/vendors", require("./routes/adminVendorRoutes"));
app.use("/api/admin", require("./routes/adminRoutes"));

// ================= RIDERS =================
app.use("/api/riders/sessions", require("./routes/riderSessionRoutes"));
app.use("/api/riders", require("./routes/riderRoutes"));
app.use(
  "/api/riders/verification",
  require("./routes/riderVerificationRoutes"),
);
app.use("/api/riders/wallet", require("./routes/riderWalletRoutes"));
app.use("/api/riders/orders", require("./routes/riderOrderFlowRoutes"));
// ================= Payments =================
const paymentRoutes = require("./routes/paymentRoutes");
app.use("/api/payments", paymentRoutes);
app.use("/api/finance", financeRoutes);
app.use("/api/transactions", require("./routes/transactionRoutes"));
// ================= Tracking  =================
// const trackingRoutes = require("./routes/trackingRoutes");
// const { getNotification } = require("./utils/sendNotification");
// app.use("/api/tracking", trackingRoutes);

//  ================= Restaurant ===========================
// app.use("/api/restaurants/menu", require("./routes/menuRoutes"));
app.use("/api/restaurants", restaurantRoutes);
app.use("/api/homeChefs", homeChefRoutes);
app.use("/api/categories", foodCategoryRoutes);
app.use("/api/deals", require("./routes/dealRoutes"));
app.use("/api/restaurantReviews", require("./routes/restaurantReviewsRoutes"));

app.use("/api/onboarding", require("./routes/onboardingRoutes"));
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/app-feedback", require("./routes/appFeedbackRoutes"));
app.use("/api/chat", chatRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/campaigns", campaignRoutes);
app.use("/api/settings", AdminSettings);

// app.use("/api/chat", require("./routes/chatRoutes"));
app.use("/api/calls", require("./routes/callRoutes"));
app.use("/api/search", require("./routes/searchRoutes"));
// app.use("/api/notifications", require("./routes/notificationRoutes"));
app.use("/api/cms", require("./routes/cmsRoutes"));

// =============================================
// API Versioning Routes
// =============================================
app.use(`${API_PREFIX_V1}/admin`, require("./routes/v1/adminRoutes"));
app.use(`${API_PREFIX_V1}/settings`, require("./routes/v1/adminSettingsRoutes"));
app.use(`${API_PREFIX_V1}/config`, require("./routes/v1/appConfigRoutes"));
app.use(`${API_PREFIX_V1}/app-feedback`, require("./routes/v1/appFeedbackRoutes"));
app.use(`${API_PREFIX_V1}/auth`, require("./routes/v1/authRoutes"));
app.use(`${API_PREFIX_V1}/calls`, require("./routes/v1/callRoutes"));
app.use(`${API_PREFIX_V1}/campaigns`, require("./routes/v1/campaignRoutes"));
app.use(`${API_PREFIX_V1}/cart`, require("./routes/v1/cartRoutes"));
app.use(`${API_PREFIX_V1}/main-category`, require("./routes/v1/categoryRoutes"));
app.use(`${API_PREFIX_V1}/chat`, require("./routes/v1/chatRoutes"));
app.use(`${API_PREFIX_V1}/cms`, require("./routes/v1/cmsRoutes"));
app.use(`${API_PREFIX_V1}/coupons`, require("./routes/v1/couponRoutes"));
app.use(`${API_PREFIX_V1}/deals`, require("./routes/v1/dealRoutes"));
app.use(`${API_PREFIX_V1}/feedback`, require("./routes/v1/feedbackRoutes"));
app.use(`${API_PREFIX_V1}/finance`, require("./routes/v1/financeRoutes"));
app.use(`${API_PREFIX_V1}/categories`, require("./routes/v1/foodCategoryRoutes"));
app.use(`${API_PREFIX_V1}/homeChefs`, require("./routes/v1/homeChefRoutes"));
app.use(`${API_PREFIX_V1}/location`, require("./routes/v1/locationRoutes"));
app.use(`${API_PREFIX_V1}/onboarding`, require("./routes/v1/onboardingRoutes"));
app.use(`${API_PREFIX_V1}/orders`, require("./routes/v1/orderRoutes"));
app.use(`${API_PREFIX_V1}/payments`, require("./routes/v1/paymentRoutes"));
app.use(`${API_PREFIX_V1}/products`, require("./routes/v1/productRoutes"));
app.use(`${API_PREFIX_V1}/quick-orders`, require("./routes/v1/quickOrderRoutes"));
app.use(`${API_PREFIX_V1}/restaurantReviews`, require("./routes/v1/restaurantReviewsRoutes"));
app.use(`${API_PREFIX_V1}/restaurants`, require("./routes/v1/restaurantRoutes"));
app.use(`${API_PREFIX_V1}/riders/orders`, require("./routes/riderOrderFlowRoutes"));
app.use(`${API_PREFIX_V1}/riders`, require("./routes/v1/riderRoutes"));
app.use(`${API_PREFIX_V1}/riders/sessions`, require("./routes/v1/riderSessionRoutes"));
app.use(
  `${API_PREFIX_V1}/riders/verification`,
  require("./routes/v1/riderVerificationRoutes"),
);
app.use(`${API_PREFIX_V1}/riders/wallet`, require("./routes/riderWalletRoutes"));
app.use(`${API_PREFIX_V1}/search`, require("./routes/v1/searchRoutes"));
app.use(`${API_PREFIX_V1}/transactions`, require("./routes/v1/transactionRoutes"));
app.use(`${API_PREFIX_V1}/vendors`, require("./routes/v1/vendorRoutes"));
app.use(`${API_PREFIX_V1}/wishlist`, require("./routes/v1/wishlistRoutes"));

// Fast Food //
// app.use("/api", categoryRoutes);
// ================= SOCKET INIT =================
const io = initSocket(server);


//  make io available globally in express
app.set("io", io);
// trackingSocket(io);


// // ================= START SERVER =================
// server.listen(5000, () => {
//   console.log("Server running on port 5000");
// });

// const PORT = process.env.PORT || 5000;

// server.listen(PORT, "0.0.0.0", () => {
//   console.log(`Server running on port ${PORT}`);
// });

// Local Development
if (process.env.NODE_ENV !== "production") {
  const PORT = process.env.PORT || 5000;
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

// Serverless Export for Vercel
module.exports = app;