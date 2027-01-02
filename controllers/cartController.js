const Cart = require("../models/Cart");
const Product = require("../models/Product");
// const { getIO } = require("../socket");

// const Product = require("../models/Product");
const Deal = require("../models/Deal");
const Campaign = require("../models/Campaign");
const mongoose = require("mongoose");
const { applyUniversalDealToProduct } = require("./productController");
const {
  PricingError,
  loadActivePromos,
  priceProduct,
  priceOffer,
  cartLineKey,
  findCartLine,
} = require("../utils/cartPricing");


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

    const activePromos = await loadActivePromos();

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

      // Price, size and add-ons come from the database, never from the app
      const priced =
        entityType === "product"
          ? await priceProduct(
              matchedEntity,
              newItem,
              activePromos,
              applyUniversalDealToProduct,
            )
          : await priceOffer(matchedEntity, newItem);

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

      const serving = newItem.serving || "full";
      const newKey = cartLineKey({
        itemType: entityType,
        productId: itemId,
        serving,
        variations: priced.variations,
        addOns: priced.addOns,
      });
      const existingIndex = cart.items.findIndex(
        (item) => cartLineKey(item) === newKey,
      );

      // Ab agar item mil gaya (index -1 nahi hai), toh quantity barha dein
      if (existingIndex > -1) {
        const existingItem = cart.items[existingIndex];
        existingItem.quantity += qty;
        existingItem.price = priced.price;
        existingItem.originalPrice = priced.originalPrice;
        existingItem.total = priced.price * existingItem.quantity;
      } else {
        // PUSH NEW CART ITEM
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
          price: priced.price,
          originalPrice: priced.originalPrice,
          quantity: qty,
          variations: priced.variations,
          addOns: priced.addOns,
          serving,
          isVeg: newItem.isVeg ?? matchedEntity.isVeg ?? false,
          isAvailable: newItem.isAvailable ?? matchedEntity.isAvailable ?? false,
          total: priced.price * qty,
        };

        cart.items.push(cartItem);
      }
    }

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
    if (err instanceof PricingError) {
      return res.status(err.status).json({ success: false, msg: err.message });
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
    let cart = await Cart.findOne({ userId: req.user.id }).lean();

    if (!cart) {
      return res.status(200).json({
        success: true,
        cart: { items: [], grandTotal: 0 },
      });
    }

    // Calculate overall Cart Grand Total dynamically for frontend ease
    const grandTotal = cart.items.reduce(
      (sum, item) => sum + (Number(item.total) || 0),
      0,
    );
    const updatedCart = { ...cart, grandTotal };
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
    const { productId, cartItemId, quantity } = req.body;

    if (!productId && !cartItemId) {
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

    const item = findCartLine(cart, req.body);

    if (!item) {
      return res.status(404).json({
        success: false,
        msg: "Item not found in cart",
      });
    }

    const newQty = Number(quantity);

    if (newQty <= 0) {
      // Quantity 0 ya us se kam hone par item remove kar dein
      cart.items = cart.items.filter((i) => i !== item);
    } else {
      // 1. Quantity update karein
      item.quantity = newQty;

      // 2. item.price already includes the size and add-ons
      item.total =
        (Number(item.price || 0)) * newQty;
    }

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
    if (err instanceof PricingError) {
      return res.status(err.status).json({ success: false, msg: err.message });
    }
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

    const activePromos = await loadActivePromos();

    for (const item of products) {
      const product = await Product.findById(item.productId).lean();

      if (!product) continue;

      const quantity = Number(item.quantity) || 1;

      const priced = await priceProduct(
        product,
        item,
        activePromos,
        applyUniversalDealToProduct,
      );
      const serving = product.serving || "full";
      const newKey = cartLineKey({
        productId: product._id,
        serving,
        variations: priced.variations,
        addOns: priced.addOns,
      });
      const existingItem = cart.items.find(
        (cartItem) => cartLineKey(cartItem) === newKey,
      );

      if (existingItem) {
        existingItem.quantity += quantity;
        existingItem.price = priced.price;
        existingItem.originalPrice = priced.originalPrice;
        existingItem.total = priced.price * existingItem.quantity;
      } else {
        cart.items.push({
          productId: product._id,
          vendorId: product.vendorId,
          name: product.name,
          weight: product.weight,
          price: priced.price,
          originalPrice: priced.originalPrice,
          total: priced.price * quantity,
          quantity,
          category: product.category,
          image: product.image || product.images[0],
          variations: priced.variations,
          addOns: priced.addOns,
          serving,
          isVeg: product.isVeg,
          description: product.description,
          isAvailable: product.isAvailable,
        });
      }
    }

    await cart.save();

    io.to(`user_${req.user.id}`).emit("cart_updated", cart);

    return res.status(200).json({
      success: true,
      msg: "Products added to cart",
      cart,
    });
  } catch (err) {
    if (err instanceof PricingError) {
      return res.status(err.status).json({ success: false, msg: err.message });
    }
    console.log("BULK ADD TO CART ERROR:", err);

    return res.status(500).json({
      success: false,
      msg: "Server Error",
    });
  }
};
