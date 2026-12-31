const mongoose = require("mongoose");

const dealSchema = new mongoose.Schema(
  {
    vendorScope: {
      type: String,
      enum: ["single", "multiple", "all"],
      default: "single",
    },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
    },
    vendorIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Vendor",
      },
    ],
    branchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "VendorBranch",
      default: null,
    },
    // Exact Campaign naming parity
    dealName: {
      type: String,
      required: true,
      trim: true,
    },
    dealType: {
      type: String,
      required: true,
      enum: [
        "flash_deal",
        "discount_deal",
        "bogo_deal",
        "combo_deal",
        // "free_delivery",
        // "payment_card_deal",
        "custom_deal",
      ],
    },
    description: {
      type: String,
      default: "",
    },

    // Dynamic offer details (Combines Menu Deals + Campaign Rules)
    offerDetails: {
      dealTitle: { type: String, default: "" },
      offerType: {
        type: String,
        enum: [
          "percentage_discount",
          "fixed_discount",
          "special_price",
          "buy_x_get_y",
          "free_item",
          // "free_delivery",
          // "payment_method_discount",
          "other",
        ],
      },
      discountType: {
        type: String,
        enum: ["percentage", "fixed_amount"],
      },
      discountValue: { type: Number, default: 0 },

      // Flexible Combo Items (Quantity support included for Menu Deals)
      comboName: { type: String, default: "" },
      itemsIncluded: [
        {
          product: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Product",
          },
          customItemName: { type: String, default: "" }, // E.g. "Crown Pizza (Large)"
          quantity: { type: Number, default: 1 },

          // Targeted Variation (e.g., Size -> Large)
          allowedVariations: [
            {
              title: { type: String }, // e.g., "Size"
              selectedOption: { type: String }, // e.g., "Large"
              price: { type: Number, default: 0 }, // Additional price if any
            },
          ],

          // Allowed/Pre-selected Add-ons (e.g., Extra Cheese)
          allowedAddOns: [
            {
              name: { type: String }, // e.g., "Extra Cheese"
              price: { type: Number, default: 0 },
              isMandatory: { type: Boolean, default: false }, // Optional ya Required
            },
          ],
        },
      ],

      // Legacy support for campaign combo array
      comboItems: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
        },
      ],

      originalPrice: { type: Number, default: 0 },
      dealPrice: { type: Number, default: 0 },

      // BOGO Details
      buyQuantity: { type: Number, default: 1 },
      getQuantity: { type: Number, default: 1 },
      // freeItemId: {
      //   type: mongoose.Schema.Types.ObjectId,
      //   ref: "Product",
      //   default: null,
      // },

      freeItemId: {
          product: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Product",
          },
          customItemName: { type: String, default: "" }, // E.g. "Crown Pizza (Large)"
          quantity: { type: Number, default: 1 },

          // Targeted Variation (e.g., Size -> Large)
          allowedVariations: [
            {
              title: { type: String }, // e.g., "Size"
              selectedOption: { type: String }, // e.g., "Large"
              price: { type: Number, default: 0 }, // Additional price if any
            },
          ],

          // Allowed/Pre-selected Add-ons (e.g., Extra Cheese)
          allowedAddOns: [
            {
              name: { type: String }, // e.g., "Extra Cheese"
              price: { type: Number, default: 0 },
              isMandatory: { type: Boolean, default: false }, // Optional ya Required
            },
          ],
        },
        
      // Payment Details
      paymentMethod: {
        type: String,
        enum: [
          "easypaisa",
          "jazzcash",
          "bank_card",
          "credit_card",
          "debit_card",
          "custom",
        ],
      },
      maxDeliveryDiscount: { type: Number, default: 0 },
    },

    // Applies On Scoping
    appliesTo: {
      type: String,
      enum: ["all_items", "category", "specific_items"],
      default: "all_items",
    },
    applicableCategories: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Category",
      },
    ],
    applicableCategoryNames: [{ type: String, trim: true }],
    applicableProducts: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
        },
        customItemName: { type: String, default: "" },
        quantity: { type: Number, default: 1 },
        allowedVariations: [
          {
            title: { type: String },
            selectedOption: { type: String },
            price: { type: Number, default: 0 },
          },
        ],
        allowedAddOns: [
          {
            name: { type: String },
            price: { type: Number, default: 0 },
            isMandatory: { type: Boolean, default: false },
          },
        ],
      },
    ],

    // Schedule & Timing (Matches Campaign Schema)
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    startTime: { type: String, default: "00:00" },
    endTime: { type: String, default: "23:59" },

    // Usage Rules & Limits
    minOrderAmount: { type: Number, default: 0 },
    maxDiscountAmount: { type: Number, default: 0 },
    usageLimit: { type: Number, default: null },
    perCustomerLimit: { type: Number, default: 1 },
    eligibleCustomers: {
      type: String,
      enum: ["all", "new_customers", "existing_customers"],
      default: "all",
    },

    // Asset & Status
    dealBanner: { type: String, default: "" },
    placement: {
      type: String,
      enum: ["home_banner", "deals_section", "category_listing", "product_listing"],
      default: "deals_section",
    },
    isActive: { type: Boolean, default: true },
    isFavourite: { type: Boolean, default: true },
    likes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
  },
  { timestamps: true },
);

dealSchema.pre("validate", function (next) {
  if (this.endDate && this.startDate && this.endDate < this.startDate) {
    return next(new Error("endDate must be after or equal to startDate"));
  }
  next();
});

module.exports = mongoose.model("Deal", dealSchema);
