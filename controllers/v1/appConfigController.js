
const AppConfig = require("../../models/AppConfig");
const { APP_TYPES, PLATFORMS } = AppConfig;
const { isStrictVersion, parseVersion, compareVersions } = require("../../utils/version");

const asCleanString = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

const upToDate = (res, message, latestVersion, minRequiredVersion, storeUrl, reviewPayload) =>
  res.status(200).json({
    success: true,
    updateType: "none",
    isUpdateRequired: false,
    message: message || "You are on the latest version",
    latestVersion: latestVersion || "",
    minRequiredVersion: minRequiredVersion || "",
    storeUrl: storeUrl || "",
    ...reviewPayload,
  });

// ==========================================
// PUBLIC: Check app version (called by the app on every launch)
// GET /app/version-check?appType=rider&platform=android&currentVersion=1.0.0
// ==========================================
exports.checkAppVersion = async (req, res) => {
  try {
    const appType = asCleanString(req.query.appType);
    const platform = asCleanString(req.query.platform) || "android";
    const currentVersion =
      typeof req.query.currentVersion === "string" ? req.query.currentVersion.trim() : "";

    if (
      !APP_TYPES.includes(appType) ||
      !PLATFORMS.includes(platform) ||
      !parseVersion(currentVersion)
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_PARAMS",
        message: "appType, platform and currentVersion are invalid or missing",
      });
    }

    const config = await AppConfig.findOne({ appType: appType.toLowerCase() }).lean();

    // Default review payload agar config na mile
    const defaultReviewPayload = {
      // show_login_screen: false,
      showLoginScreen: false,
      // banner_message: "",
      bannerMessage: "",
    };

    // Fail-open: if nothing is configured yet, never block the app.
    if (!config) {
      console.warn(`APP CONFIG MISSING for appType='${appType}'`);
      return upToDate(res, "App is up to date", "", "", "", defaultReviewPayload);
    }

    // Short cache: the app calls this on every launch.
    res.set("Cache-Control", "public, max-age=60");

    const platformConfig = (config.platforms && config.platforms[platform]) || {};
    const { latestVersion = "", minRequiredVersion = "", storeUrl = "", reviewConfigs = [] } = platformConfig;

    // Strict version matching
    const matchedReview = Array.isArray(reviewConfigs)
      ? reviewConfigs.find((rc) => rc && String(rc.version).trim() === currentVersion)
      : null;

    const isLoginActive = matchedReview
      ? (matchedReview.showLoginScreen === true || matchedReview.showLoginScreen === "true")
      : false;

    const bannerText = matchedReview && matchedReview.bannerMessage
      ? String(matchedReview.bannerMessage).trim()
      : "";

    // Both snake_case & camelCase for 100% client compatibility
    const reviewPayload = {
      // show_login_screen: isLoginActive,
      showLoginScreen: isLoginActive,
      // banner_message: bannerText,
      bannerMessage: bannerText,
    };

    // 1. Maintenance mode
    if (config.isMaintenanceMode) {
      return res.status(200).json({
        success: true,
        updateType: "maintenance",
        isUpdateRequired: true,
        title: config.maintenanceTitle || "Under Maintenance",
        message: config.maintenanceMessage || "System is undergoing scheduled maintenance.",
        latestVersion,
        minRequiredVersion,
        storeUrl,
        ...reviewPayload,
      });
    }

    // 2. Force update: currentVersion < minRequiredVersion
    if (minRequiredVersion && compareVersions(currentVersion, minRequiredVersion) === -1) {
      return res.status(200).json({
        success: true,
        updateType: "force",
        isUpdateRequired: true,
        title: "Update Required",
        message: config.forceUpdateMessage || "Please update to continue using the app.",
        latestVersion: latestVersion || minRequiredVersion,
        minRequiredVersion,
        storeUrl,
        ...reviewPayload,
      });
    }

    // 3. Optional update: currentVersion < latestVersion
    if (latestVersion && compareVersions(currentVersion, latestVersion) === -1) {
      return res.status(200).json({
        success: true,
        updateType: "normal",
        isUpdateRequired: false,
        title: config.updateTitle || "New Update Available",
        message: config.updateMessage || "A new version of the app is available.",
        latestVersion,
        minRequiredVersion: minRequiredVersion || null,
        storeUrl,
        ...reviewPayload,
      });
    }

    // 4. Up to date (Latest Version Case)
    return upToDate(
      res,
      "You are on the latest version",
      latestVersion,
      minRequiredVersion,
      storeUrl,
      reviewPayload
    );
  } catch (err) {
    console.error("CHECK APP VERSION ERROR:", err);
    return res.status(500).json({
      success: false,
      code: "SERVER_ERROR",
      message: "Something went wrong. Please try again later.",
    });
  }
};

// ==========================================
// ADMIN: Set or update app config & review flags
// PUT /admin/app-config
// ==========================================
exports.updateAppVersionConfig = async (req, res) => {
  try {
    const body = req.body || {};
    const appType = asCleanString(body.appType);

    if (!APP_TYPES.includes(appType)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_APP_TYPE",
        message: `appType must be one of: ${APP_TYPES.join(", ")}`,
      });
    }

    const set = {};

    for (const platform of PLATFORMS) {
      //  Dono cases handle honge: body.android YA body.platforms.android
      const data = body[platform] !== undefined 
        ? body[platform] 
        : (body.platforms && body.platforms[platform]);

      if (data === undefined) continue;

      const { latestVersion, minRequiredVersion, storeUrl, reviewConfigs } = data || {};

      if (latestVersion !== undefined && minRequiredVersion !== undefined) {
        if (!isStrictVersion(latestVersion) || !isStrictVersion(minRequiredVersion)) {
          return res.status(400).json({
            success: false,
            code: "INVALID_VERSION",
            message: `${platform}: latestVersion and minRequiredVersion must look like 1.2.3`,
          });
        }

        if (compareVersions(minRequiredVersion, latestVersion) === 1) {
          return res.status(400).json({
            success: false,
            code: "MIN_GREATER_THAN_LATEST",
            message: `${platform}: minRequiredVersion cannot be higher than latestVersion`,
          });
        }

        set[`platforms.${platform}.latestVersion`] = latestVersion.trim();
        set[`platforms.${platform}.minRequiredVersion`] = minRequiredVersion.trim();
      }

      if (storeUrl !== undefined) {
        if (typeof storeUrl !== "string" || (storeUrl && !/^https:\/\//i.test(storeUrl.trim()))) {
          return res.status(400).json({
            success: false,
            code: "INVALID_STORE_URL",
            message: `${platform}: storeUrl must start with https://`,
          });
        }
        set[`platforms.${platform}.storeUrl`] = storeUrl.trim();
      }

      // Review Configs sanitize & ensure boolean showLoginScreen
      if (Array.isArray(reviewConfigs)) {
        const sanitizedConfigs = [];
        for (const rc of reviewConfigs) {
          if (!isStrictVersion(rc.version)) {
            return res.status(400).json({
              success: false,
              code: "INVALID_REVIEW_VERSION",
              message: `${platform}: reviewConfig version must look like 1.2.3`,
            });
          }
          sanitizedConfigs.push({
            version: rc.version.trim(),
            showLoginScreen: rc.showLoginScreen === true || rc.showLoginScreen === "true",
            bannerMessage: typeof rc.bannerMessage === "string" ? rc.bannerMessage.trim() : "",
          });
        }
        set[`platforms.${platform}.reviewConfigs`] = sanitizedConfigs;
      }
    }

    const textFields = [
      "updateTitle",
      "updateMessage",
      "forceUpdateMessage",
      "maintenanceTitle",
      "maintenanceMessage",
    ];
    for (const field of textFields) {
      if (typeof body[field] === "string" && body[field].trim()) {
        set[field] = body[field].trim();
      }
    }

    if (body.isMaintenanceMode !== undefined) {
      if (typeof body.isMaintenanceMode !== "boolean") {
        return res.status(400).json({
          success: false,
          code: "INVALID_MAINTENANCE_FLAG",
          message: "isMaintenanceMode must be true or false",
        });
      }
      set.isMaintenanceMode = body.isMaintenanceMode;
    }

    if (Object.keys(set).length === 0) {
      return res.status(400).json({
        success: false,
        code: "NOTHING_TO_UPDATE",
        message: "No valid fields were sent",
      });
    }

    if (req.user && req.user._id) {
      set.updatedBy = req.user._id;
    }

    // FORCE UPDATE
    const updatedConfig = await AppConfig.findOneAndUpdate(
      { appType },
      { $set: set },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    return res.status(200).json({
      success: true,
      message: `App config for '${appType}' updated successfully`,
      data: updatedConfig,
    });
  } catch (err) {
    console.error("UPDATE APP VERSION CONFIG ERROR:", err);
    return res.status(500).json({
      success: false,
      code: "SERVER_ERROR",
      message: "Something went wrong. Please try again later.",
    });
  }
};