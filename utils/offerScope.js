const mongoose = require("mongoose");

// Query filter: offers for this vendor alone, for a group that includes it, or
// for everyone. Uses $and so it can sit beside a query's own $or.
exports.offersForVendor = (vendorId) => {
  const id = new mongoose.Types.ObjectId(String(vendorId));
  return {
    $and: [
      { $or: [{ vendorId: id }, { vendorIds: id }, { vendorScope: "all" }] },
    ],
  };
};

// The same rule for an offer that is already loaded.
exports.offerAppliesToVendor = (offer, vendorId) => {
  const target = String(vendorId);
  if (offer.vendorScope === "all") return true;
  if (offer.vendorScope === "multiple") {
    return (offer.vendorIds || []).some((v) => String(v?._id || v) === target);
  }
  const owner = offer.vendorId?._id || offer.vendorId;
  return !owner || String(owner) === target;
};
