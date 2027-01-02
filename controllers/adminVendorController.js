// Vendor management for the admin panel. Vendors manage their own profile
// through vendorController; those handlers act on the logged-in vendor, so they
// can't be used by an admin to edit somebody else.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const Vendor = require("../models/Vendor");
const VendorBranch = require("../models/VendorBranch");

const PACKAGES = ["basic", "premium", "featured"];
const PRIVATE_FIELDS = "-otp -otpExpire -firebaseToken -fcmToken";

const TEXT_FIELDS = [
  "businessName",
  "businessDescription",
  "businessEmail",
  "businessPhone",
  "ownerName",
  "ownerPhone",
  "ownerEmail",
  "cnicNumber",
  "businessType",
  "category",
  "businessRegistrationNumber",
  "taxNumber",
  "foodLicenseNumber",
  "verificationStatus",
  "rejectionReason",
];
const BOOLEAN_FIELDS = ["isActive", "isSponsored", "isBlocked"];
const PAYOUT_FIELDS = [
  "accountHolderName",
  "paymentMethod",
  "bankName",
  "accountNumber",
  "iban",
  "walletNumber",
  "isVerified",
];
const MEDIA_FIELDS = [
  "logo",
  "coverImage",
  "profilePicture",
  "cnicFrontPicture",
  "cnicBackPicture",
  "incorporationCertificate",
  "foodSafetyLicense",
  "ntnCertificate",
];
const BRANCH_FIELDS = [
  "branchName",
  "branchCode",
  "phone",
  "email",
  "address",
  "area",
  "city",
  "zipCode",
  "country",
  "openingHours",
  "isActive",
  "isOpen",
  "isRushMode",
  "isFreeDelivery",
  "commissionRate",
  "minOrderValue",
  "deliveryRadiusKm",
];

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function sendError(res, err) {
  const isBadInput =
    err instanceof mongoose.Error.ValidationError ||
    err instanceof mongoose.Error.CastError;
  const status = err.status || (isBadInput ? 400 : 500);
  if (status === 500) console.error("ADMIN VENDOR ERROR:", err);
  return res.status(status).json({ success: false, message: err.message });
}

// The panel sends JSON strings inside FormData when there are files, and plain
// JSON for small updates such as changing a package.
function parseJson(value, label) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new RequestError(`Invalid ${label} data`);
  }
}

function readInput(req) {
  const body = req.body || {};
  const vendor = body.vendor === undefined ? body : parseJson(body.vendor, "vendor");
  const branches = parseJson(body.branches, "branches");
  if (!vendor || typeof vendor !== "object") {
    throw new RequestError("Invalid vendor data");
  }
  if (branches !== undefined && !Array.isArray(branches)) {
    throw new RequestError("Branches must be a list");
  }
  return { vendor, branches };
}

// Same folder server.js serves at /uploads. Names are unique so that two
// vendors uploading "logo.png" don't overwrite each other.
async function saveFile(file) {
  const dir =
    process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
      ? path.join(os.tmpdir(), "uploads")
      : path.join(__dirname, "../uploads");
  await fs.promises.mkdir(dir, { recursive: true });
  const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "");
  const name = `vendor-${crypto.randomUUID()}${ext}`;
  await fs.promises.writeFile(path.join(dir, name), file.buffer);
  const baseUrl = process.env.BACKEND_URL || "https://api.omnigoapp.com";
  return `${baseUrl}/uploads/${name}`;
}

function parseDate(value, label) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new RequestError(`Invalid ${label}`);
  return date;
}

function applyVendor(vendor, input, adminId) {
  for (const field of TEXT_FIELDS) {
    if (input[field] !== undefined) vendor[field] = String(input[field] ?? "").trim();
  }
  for (const field of BOOLEAN_FIELDS) {
    if (input[field] !== undefined) vendor[field] = input[field] === true;
  }
  for (const field of PAYOUT_FIELDS) {
    if (input.payout?.[field] !== undefined) {
      vendor.set(`payout.${field}`, input.payout[field]);
    }
  }

  if (input.package !== undefined) {
    if (!PACKAGES.includes(input.package)) {
      throw new RequestError(`Package must be one of: ${PACKAGES.join(", ")}`);
    }
    vendor.package = input.package;
  }
  if (input.packageDetails) {
    const startDate = parseDate(input.packageDetails.startDate, "package start date");
    const endDate = parseDate(input.packageDetails.endDate, "package end date");
    if (startDate && endDate && endDate < startDate) {
      throw new RequestError("Package end date must be on or after the start date");
    }
    vendor.packageDetails = {
      startDate,
      endDate,
      isPaid: input.packageDetails.isPaid === true,
    };
  }

  if (vendor.isModified("verificationStatus")) {
    vendor.reviewedBy = adminId;
    vendor.reviewedAt = new Date();
  }
  if (!vendor.businessName) throw new RequestError("Business name is required");
  if (!vendor.businessPhone) throw new RequestError("Business phone is required");
}

async function applyFiles(vendor, input, files = []) {
  const byField = Object.fromEntries(files.map((f) => [f.fieldname, f]));
  for (const field of MEDIA_FIELDS) {
    if (byField[field]) vendor[field] = await saveFile(byField[field]);
  }
  if (Array.isArray(input.otherDocuments)) {
    const documents = [];
    for (const [index, doc] of input.otherDocuments.entries()) {
      const upload = byField[`otherDocuments.${index}.file`];
      const existing = /^https?:\/\//i.test(doc?.file) ? doc.file : "";
      const file = upload ? await saveFile(upload) : existing;
      if (file) documents.push({ name: String(doc?.name || ""), file });
    }
    vendor.otherDocuments = documents;
  }
}

// Returns validated, unsaved branch documents.
async function buildBranches(vendor, inputs = []) {
  const docs = [];
  for (const input of inputs) {
    let branch;
    if (input._id) {
      branch = await VendorBranch.findOne({ _id: input._id, vendorId: vendor._id });
      if (!branch) throw new RequestError("Branch not found for this vendor", 404);
    } else {
      branch = new VendorBranch({ vendorId: vendor._id });
    }
    for (const field of BRANCH_FIELDS) {
      if (input[field] !== undefined) branch.set(field, input[field]);
    }
    if (input.zone !== undefined) branch.zone = input.zone || null;
    if (!branch.phone) branch.phone = vendor.businessPhone;
    if (input.latitude !== undefined && input.longitude !== undefined) {
      // [latitude, longitude] is the order the rest of the vendor code stores.
      branch.location = {
        type: "Point",
        coordinates: [Number(input.latitude) || 0, Number(input.longitude) || 0],
      };
    }
    await branch.validate();
    docs.push(branch);
  }
  return docs;
}

async function assertPhoneIsFree(vendor) {
  if (!vendor.isNew && !vendor.isModified("businessPhone")) return;
  const taken = await Vendor.exists({
    businessPhone: vendor.businessPhone,
    _id: { $ne: vendor._id },
  });
  if (taken) {
    throw new RequestError("Phone number already registered to a vendor", 409);
  }
}

async function findVendor(id) {
  const vendor = mongoose.isValidObjectId(id)
    ? await Vendor.findById(id).select(PRIVATE_FIELDS)
    : null;
  if (!vendor) throw new RequestError("Vendor not found", 404);
  return vendor;
}

// GET /api/admin/vendors?status=&package=&packageActive=&search=&page=&limit=
exports.listVendors = async (req, res) => {
  try {
    const { status, search, packageActive } = req.query;
    const conditions = [];

    if (status === "blocked") {
      conditions.push({ isBlocked: true });
    } else if (status && status !== "all") {
      conditions.push({ verificationStatus: String(status), isBlocked: { $ne: true } });
    }

    if (PACKAGES.includes(req.query.package)) {
      // Vendors saved before packages existed count as basic.
      conditions.push({
        package: req.query.package === "basic" ? { $in: ["basic", "", null] } : req.query.package,
      });
    }

    // End dates are stored as midnight and include that whole day.
    if (packageActive === "true") {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      conditions.push({ isBlocked: { $ne: true } });
      conditions.push({
        $or: [
          { "packageDetails.endDate": null },
          { "packageDetails.endDate": { $gte: today } },
        ],
      });
    }

    const term = String(search || "").trim();
    if (term) {
      const regex = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      conditions.push({
        $or: ["businessName", "businessEmail", "businessPhone", "ownerName", "category"].map(
          (field) => ({ [field]: regex }),
        ),
      });
    }

    const filter = conditions.length ? { $and: conditions } : {};
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 1000);

    const [vendors, total] = await Promise.all([
      Vendor.find(filter)
        .select(PRIVATE_FIELDS)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Vendor.countDocuments(filter),
    ]);

    return res.json({
      success: true,
      vendors,
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
    });
  } catch (err) {
    return sendError(res, err);
  }
};

// GET /api/admin/vendors/:id
exports.getVendor = async (req, res) => {
  try {
    const vendor = await findVendor(req.params.id);
    const branches = await VendorBranch.find({ vendorId: vendor._id }).sort({ createdAt: 1 });
    return res.json({ success: true, vendor, branches });
  } catch (err) {
    return sendError(res, err);
  }
};

// POST /api/admin/vendors
exports.createVendor = async (req, res) => {
  try {
    const input = readInput(req);
    if (!input.branches?.length) throw new RequestError("At least one branch is required");

    const vendor = new Vendor();
    applyVendor(vendor, input.vendor, req.user.id);
    await assertPhoneIsFree(vendor);
    await vendor.validate();
    const branches = await buildBranches(vendor, input.branches);
    await applyFiles(vendor, input.vendor, req.files);
    await vendor.save();

    try {
      await VendorBranch.insertMany(branches);
    } catch (err) {
      // Don't leave a vendor behind without its branches.
      await VendorBranch.deleteMany({ vendorId: vendor._id });
      await Vendor.deleteOne({ _id: vendor._id });
      throw err;
    }

    return res.status(201).json({
      success: true,
      message: "Vendor created successfully",
      vendor: await findVendor(vendor._id),
      branches,
    });
  } catch (err) {
    return sendError(res, err);
  }
};

// PUT /api/admin/vendors/:id  (only the fields that are sent are changed)
exports.updateVendor = async (req, res) => {
  try {
    const input = readInput(req);
    const vendor = await findVendor(req.params.id);
    applyVendor(vendor, input.vendor, req.user.id);
    await assertPhoneIsFree(vendor);
    await vendor.validate();
    const branches = await buildBranches(vendor, input.branches);
    await applyFiles(vendor, input.vendor, req.files);
    await vendor.save();
    for (const branch of branches) await branch.save();

    return res.json({
      success: true,
      message: "Vendor updated successfully",
      vendor,
      branches: await VendorBranch.find({ vendorId: vendor._id }).sort({ createdAt: 1 }),
    });
  } catch (err) {
    return sendError(res, err);
  }
};
