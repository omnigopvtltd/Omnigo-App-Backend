const Cart = require("../models/Cart");
const Product = require("../models/Product");
// const { getIO } = require("../socket");

// const Product = require("../models/Product");
const Deal = require("../models/Deal");
const Campaign = require("../models/Campaign");
const mongoose = require("mongoose");
const {
  repriceItems,
  selectionKey,
  withOptions,
  OfferError,
} = require("../utils/offerPricing");


exports.addToCart = async (req, res) => {
  try {
    const io = req.app.get("io");
    const { items } = req.body;

    // console.log("ADD TO CART REQUEST BODY:", JSON.stringify(req.body, null, 2));

    // 1. Array Validation
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        msg: "Please select at least one item",
      });
    }

    // 2. Fetch or Create Cart
    let cart = await Cart.findOne({ userId: req.user.id });
    if (!cart) {
      cart = new Cart({
        userId: req.user.id,
        items: [],
      });
    }

    // 3. Process Each Incoming Item
    for (const newItem of items) {
      // console.log("New Item", newItem);
      const itemId = newItem.productId || newItem.itemId || newItem.id;
      if (!itemId || !mongoose.Types.ObjectId.isValid(itemId)) continue;

      const qty = Number(newItem.quantity) > 0 ? Number(newItem.quantity) : 1;

      // Parallel Fetch: Product, Deal, or Campaign
      const [product, deal, campaign] = await Promise.all([
        Product.findById(itemId).lean(),
        Deal.findById(itemId).lean(),
        Campaign.findById(itemId).lean(),
      ]);

      const matchedEntity = product || deal || campaign;
      if (!matchedEntity) {
        console.log(`No entity found for ID: ${itemId}`);
        continue;
      }

      // Determine Entity Type
      let entityType = "product";
      let refModel = "Product";
      if (deal) {
        entityType = "deal";
        refModel = "Deal";
      } else if (campaign) {
        entityType = "campaign";
        refModel = "Campaign";
      }

      // Safe Extraction of Price Across Entity Types
      const offer = matchedEntity.offerDetails || {};
      const unitPrice = Number(
        newItem.price ??
          matchedEntity.discountPrice ??
          offer.dealPrice ??
          matchedEntity.price ??
          offer.originalPrice ??
          0,
      );

      const originalUnitPrice = Number(
        matchedEntity.price ?? offer.originalPrice ?? unitPrice,
      );

      // Safe Extraction of Name & Image
      const itemName =
        newItem.name ||
        matchedEntity.name ||
        matchedEntity.title ||
        matchedEntity.dealName ||
        matchedEntity.campaignName ||
        "Item";

      const itemImage =
        newItem.image ||
        matchedEntity.image ||
        (Array.isArray(matchedEntity.images)
          ? matchedEntity.images[0]
          : null) ||
        matchedEntity.dealBanner ||
        matchedEntity.campaignBanner ||
        "";

      const vendorId =
        matchedEntity.vendorId?._id || matchedEntity.vendorId || null;

      // Variations & Add-Ons Arrays
      const incomingAddOns = Array.isArray(newItem.addOns)
        ? newItem.addOns
        : [];
      const incomingVariations = withOptions(newItem.variations);

      // Serving
      const incomingServing = newItem.serving;
      // console.log(incomingAddOns, incomingVariations, incomingServing);

      // Calculate Variations Sum & Add-Ons Sum
      const addOnsUnitSum = incomingAddOns.reduce(
        (sum, a) => sum + (Number(a.price) || 0),
        0,
      );

      const variationsUnitSum = incomingVariations.reduce((sum, v) => {
        if (v.options && Array.isArray(v.options)) {
          return (
            sum +
            v.options.reduce((oSum, o) => oSum + (Number(o.price) || 0), 0)
          );
        }
        return sum + (Number(v.price) || 0);
      }, 0);

      // Single Unit Base Price = Item Base + Variation Extra Cost
      const singleItemPriceWithVariations =
        variationsUnitSum === 0 ? unitPrice : variationsUnitSum;

      // Check if exact same item exists in user cart
      // const existingIndex = cart.items.findIndex((item) => {
      //   return (
      //     item.productId &&
      //     item.productId.toString() === itemId.toString() &&
      //     item.itemType === entityType

      //   );
      // });

      const incomingKey = selectionKey(incomingVariations, incomingAddOns);

      // Helper function to compare addOns arrays (order independent deep comparison)
      const areAddOnsEqual = (addOns1 = [], addOns2 = []) => {
        if (addOns1.length !== addOns2.length) return false;

        // Sort and compare each addon ID and quantity
        const sorted1 = [...addOns1].sort((a, b) =>
          a.addOnId.toString().localeCompare(b.addOnId.toString()),
        );
        const sorted2 = [...addOns2].sort((a, b) =>
          a.addOnId.toString().localeCompare(b.addOnId.toString()),
        );

        for (let i = 0; i < sorted1.length; i++) {
          if (
            sorted1[i].addOnId.toString() !== sorted2[i].addOnId.toString() ||
            sorted1[i].quantity !== sorted2[i].quantity
          ) {
            return false;
          }
        }
        return true;
      };

      // ==========================================
      // Updated existingIndex search in Cart Controller
      // ==========================================
      const existingIndex = cart.items.findIndex((item) => {
        // 1. Check Product ID & Type
        const isProductSame =
          item.productId.toString() === itemId.toString() &&
          item.itemType === entityType;
        if (!isProductSame) return false;
        // console.log(req.body, incomingServing);
        // 2. Check Serving (e.g., "full")
        const isServingSame = items?.serving ? item.serving === incomingServing : item.serving;
        if (!isServingSame) return false;

        // Same variations and add-ons: one line. Older lines have no key.
        if (item.selectionKey !== undefined) {
          return item.selectionKey === incomingKey;
        }

        // 3. Check Variation Name (e.g., "Small")
        // Hum dekh rahe hain ke pehle wale item ka variation name aur naye wale ka naam same hai ya nahi
        const oldVarName =
          item.variations && item.variations[0]
            ? item.variations[0].options[0].name
            : "";
        const newVarName =
          items?.variations && items?.variations[0]
            ? incomingVariations[0].options[0].name
            : "";
        if (oldVarName !== newVarName) return false;

        // 4. Check Add-on Name (e.g., "Extra Cheese")
        const oldAddOnName =
          item.addOns && item.addOns[0] ? item.addOns[0].name : "";
        const newAddOnName =
         items?.addOns && items.addOns[0] 
            ? incomingAddOns[0].name 
            : "";
        if (oldAddOnName !== newAddOnName) return false;

        // Agar sab kuch match ho gaya, toh matlab item same hai!
        return true;
      });

      // Ab agar item mil gaya (index -1 nahi hai), toh quantity barha dein
      if (existingIndex > -1) {
        cart.items[existingIndex].quantity += Number(
          qty || req.body.items.quantity || 1,
        );
        cart.items[existingIndex].total =
          cart.items[existingIndex].quantity * cart.items[existingIndex].price;
        // }

        // if (existingIndex > -1) {
        //   // UPDATE EXISTING CART ITEM
        //   const existingItem = cart.items[existingIndex];

        //   if (incomingAddOns.length > 0) existingItem.addOns = incomingAddOns;
        //   if (incomingVariations.length > 0)
        //     existingItem.variations = incomingVariations;

        //   existingItem.quantity += qty;

        //   const currentAddOnsSum = existingItem.addOns.reduce(
        //     (sum, a) => sum + (Number(a.price) || 0),
        //     0,
        //   );

        //   const currentVarSum = existingItem.variations.reduce((sum, v) => {
        //     if (v.options && Array.isArray(v.options)) {
        //       return (
        //         sum +
        //         v.options.reduce((oSum, o) => oSum + (Number(o.price) || 0), 0)
        //       );
        //     }
        //     return sum + (Number(v.price) || 0);
        //   }, 0);

        //   // Final Line Total = (Item Unit Price + Variations + AddOns) * Total Quantity
        //   existingItem.total =
        //     (Number(currentVarSum || existingItem.price || unitPrice) +
        //       currentAddOnsSum) *
        //     existingItem.quantity;
      } else {
        // PUSH NEW CART ITEM
        const lineItemTotal =
          (unitPrice) * qty;

        const cartItem = {
          orderFrom: newItem.orderFrom || matchedEntity.category || "fast-food",
          itemType: entityType,
          productId: matchedEntity._id,
          itemTypeRef: refModel,
          vendorId: vendorId,
          name: itemName,
          image: itemImage,
          category: matchedEntity.category || newItem.category || entityType,
          weight: matchedEntity.weight || newItem.weight || "",
          price: unitPrice,
          originalPrice: originalUnitPrice,
          quantity: qty,
          variations: incomingVariations,
          addOns: incomingAddOns,
          selectionKey: incomingKey,
          serving: newItem.serving || "full",
          isVeg: newItem.isVeg ?? matchedEntity.isVeg ?? false,
          isAvailable: newItem.isAvailable ?? matchedEntity.isAvailable ?? false,
          total: lineItemTotal,
        };

        cart.items.push(cartItem);
      }
    }

    // Deals decide the price here, whatever price the app sent
    await repriceItems(cart.items, { strict: true });
    await cart.save();

    // 4. Socket Notification
    if (io) {
      io.to(`user:${req.user.id}`).emit("cart_updated", cart);
    }

    return res.status(200).json({
      success: true,
      msg: "Added to cart successfully",
      itemsCount: cart.items.length,
      cart,
    });
  } catch (err) {
    if (err instanceof OfferError) {
      return res.status(400).json({ success: false, msg: err.message });
    }
    console.error("ADD TO CART ERROR:", err);
    return res.status(500).json({
      success: false,
      msg: "Server Error",
      error: err.message,
    });
  }
};
// ================= GET CART =================
exports.getCart = async (req, res) => {
  try {
    const cartDoc = await Cart.findOne({ userId: req.user.id });

    if (!cartDoc) {
      return res.status(200).json({
        success: true,
        cart: { items: [], grandTotal: 0 },
      });
    }

    // A deal may have started, changed or ended since the items were added
    await repriceItems(cartDoc.items);
    if (cartDoc.isModified()) await cartDoc.save();
    const cart = cartDoc.toObject();

    // Calculate overall Cart Grand Total dynamically for frontend ease
    const grandTotal = cart.items.reduce(
      (sum, item) => sum + (Number(item.total) || 0),
      0,
    );
    return res.status(200).json({
      success: true,
      cart: {
        ...cart,
        grandTotal,
      },
    });
  } catch (err) {
    console.error("GET CART ERROR:", err);
    return res.status(500).json({
      success: false,
      msg: "Server Error",
      error: err.message,
    });
  }
};

// ================= UPDATE CART =================
exports.updateCart = async (req, res) => {
  try {
    const io = req.app.get("io");
    const { productId, quantity } = req.body;

    if (!productId) {
      return res.status(400).json({
        success: false,
        msg: "ProductId required",
      });
    }

    const cart = await Cart.findOne({
      userId: req.user.id,
    });

    if (!cart) {
      return res.status(404).json({
        success: false,
        msg: "Cart not found",
      });
    }

    // The cart line's own _id picks one variation; a product id picks the first
    const item =
      cart.items.find((i) => i._id.toString() === productId.toString()) ||
      cart.items.find(
        (i) => i.productId && i.productId.toString() === productId.toString(),
      );

    if (!item) {
      return res.status(404).json({
        success: false,
        msg: "Item not found in cart",
      });
    }

    const newQty = Number(quantity);

    if (newQty <= 0) {
      // Quantity 0 ya us se kam hone par item remove kar dein
      const byLine = item._id.toString() === productId.toString();
      cart.items = cart.items.filter((i) =>
        byLine
          ? i._id.toString() !== productId.toString()
          : i.productId && i.productId.toString() !== productId.toString(),
      );
    } else {
      // 1. Quantity update karein
      item.quantity = newQty;

      // 2. Safe AddOns & Variations price calculation
      const addOnsPrice = (item.addOns || []).reduce(
        (sum, addOn) => sum + (Number(addOn.price) || 0),
        0,
      );

      const variationsPrice = (item.variations || []).reduce(
        (sum, variation) => sum + (Number(variation.price) || 0),
        0,
      );

      // 3. Recalculate Item Total: (Base Price + AddOns + Variations) * Quantity
      // item.total =
      //   (Number(item.price || 0) + addOnsPrice + variationsPrice) * newQty;
      item.total =
        (Number(item.price || 0)) * newQty;
    }

    await repriceItems(cart.items);
    await cart.save();

    // Socket Event Emit (Ensured room format consistency `user:${req.user.id}`)
    if (io) {
      io.to(`user:${req.user.id}`).emit("cart_updated", cart);
    }

    return res.status(200).json({
      success: true,
      msg: "Cart updated successfully",
      cart,
    });
  } catch (err) {
    console.error("UPDATE CART ERROR:", err);

    return res.status(500).json({
      success: false,
      msg: "Server Error",
      error: err.message,
    });
  }
};

// ================= REMOVE ITEM =================
exports.removeItem = async (req, res) => {
  try {
    const io = req.app.get("io");
    const removeId = req.params.id; // URL parameter se aane wali ID

    if (!removeId) {
      return res.status(400).json({
        success: false,
        msg: "Item ID is required",
      });
    }

    const cart = await Cart.findOne({
      userId: req.user.id,
    });

    if (!cart) {
      return res.status(404).json({
        success: false,
        msg: "Cart not found",
      });
    }

    // Filter array: ObjectId ko string me convert karke compare karein
    cart.items = cart.items.filter((item) => {
      const pId = item.productId ? item.productId.toString() : null;
      const dId = item.dealId ? item.dealId.toString() : null;
      const cId = item.campaignId ? item.campaignId.toString() : null;
      const subItemId = item._id ? item._id.toString() : null;

      // Agar ID productId, dealId, campaignId, ya item._id me se kisi se match ho jaye toh usko array se nikaal do
      const isMatch =
        pId === removeId ||
        dId === removeId ||
        cId === removeId ||
        subItemId === removeId;

      return !isMatch; // Jis par match hoga, wo filter out (remove) ho jaye ga
    });

    await cart.save();

    // Socket Room Naming Check: user: ID format match karein
    if (io) {
      io.to(`user:${req.user.id}`).emit("cart_updated", cart);
    }

    return res.status(200).json({
      success: true,
      msg: "Item removed successfully",
      cart,
    });
  } catch (err) {
    console.error("REMOVE ITEM ERROR:", err);

    return res.status(500).json({
      success: false,
      msg: "Server Error",
      error: err.message,
    });
  }
};
// ================= CLEAR CART =================
exports.clearCart = async (req, res) => {
  try {
    const io = req.app.get("io");

    const cart = await Cart.findOne({
      userId: req.user.id,
    });

    if (!cart) {
      return res.status(404).json({
        success: false,
        msg: "Cart not found",
      });
    }

    cart.items = [];

    await cart.save();

    io.to(`user:${req.user.id}`).emit("cart_updated", cart);

    res.status(200).json({
      success: true,
      msg: "Cart cleared",
      cart,
    });
  } catch (err) {
    console.log("CLEAR CART ERROR:", err);

    res.status(500).json({
      success: false,
      msg: "Server Error",
    });
  }
};

// ================= BULK ADD TO CART =================
exports.bulkAddToCart = async (req, res) => {
  try {
    const io = req.app.get("io");

    const { products } = req.body;

    if (!products || !Array.isArray(products) || products.length === 0) {
      return res.status(400).json({
        success: false,
        msg: "Products array is required",
      });
    }

    let cart = await Cart.findOne({
      userId: req.user.id,
    });

    if (!cart) {
      cart = new Cart({
        userId: req.user.id,
        items: [],
      });
    }

    for (const item of products) {
      const product = await Product.findById(item.productId);

      if (!product) continue;

      const quantity = Number(item.quantity) || 1;

      const existingIndex = cart.items.findIndex(
        (cartItem) => cartItem.productId.toString() === product._id.toString(),
      );

      if (existingIndex > -1) {
        cart.items[existingIndex].quantity += quantity;
      } else {
        cart.items.push({
          productId: product._id,
          name: product.name,
          weight: product.weight,
          price: product.price,
          quantity,
          category: product.category,
          image: product.image || product.images[0],
          // Only what was chosen, not everything the product offers
          variations: withOptions(item.variations),
          addOns: Array.isArray(item.addOns) ? item.addOns : [],
          serving: product.serving,
          isVeg: product.isVeg,
          description: product.description,
          isAvailable: product.isAvailable,
        });
      }
    }

    await repriceItems(cart.items);
    await cart.save();

    io.to(`user_${req.user.id}`).emit("cart_updated", cart);

    return res.status(200).json({
      success: true,
      msg: "Products added to cart",
      cart,
    });
  } catch (err) {
    console.log("BULK ADD TO CART ERROR:", err);

    return res.status(500).json({
      success: false,
      msg: "Server Error",
    });
  }
};
