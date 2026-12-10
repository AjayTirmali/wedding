const Razorpay = require('razorpay');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const User = require('../models/User');
const Service = require('../models/Service');
const dotenv = require('dotenv');
dotenv.config();

// Initialize Razorpay
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// Create order
exports.createOrder = async (req, res) => {
  try {
    const { amount, services } = req.body;

    if (!Array.isArray(services) || services.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'At least one service is required'
      });
    }

    // Accept either full service objects ({ _id }) or bare IDs.
    const serviceIds = services.map(service =>
      service && typeof service === 'object' ? service._id : service
    );

    if (serviceIds.some(id => !mongoose.Types.ObjectId.isValid(id))) {
      return res.status(400).json({
        success: false,
        message: 'One or more services are invalid'
      });
    }

    const validServices = await Service.find({ _id: { $in: serviceIds } });
    const priceById = new Map(
      validServices.map(service => [service._id.toString(), service.price])
    );

    if (serviceIds.some(id => !priceById.has(id.toString()))) {
      return res.status(400).json({
        success: false,
        message: 'One or more services are invalid'
      });
    }

    // Never trust the client-supplied amount: recompute it from DB prices
    // (same sum-of-prices logic the client uses for its cart total).
    const serverTotal = serviceIds.reduce(
      (sum, id) => sum + priceById.get(id.toString()),
      0
    );

    if (amount !== undefined && Number(amount) !== serverTotal) {
      return res.status(400).json({
        success: false,
        message: 'Amount does not match the selected services'
      });
    }

    // Create Razorpay order
    const options = {
      amount: serverTotal * 100, // amount in smallest currency unit (paise)
      currency: 'INR',
      receipt: `order_${Date.now()}`,
      payment_capture: 1 // Auto capture payment
    };

    const order = await razorpay.orders.create(options);

    // Create booking with pending status
    const booking = await Booking.create({
      user: req.user.id,
      services: serviceIds,
      totalAmount: serverTotal,
      razorpayOrderId: order.id,
      status: 'Pending',
      paymentStatus: 'pending'
    });

    // Get user details for prefilling
    const user = await User.findById(req.user.id)
      .select('name email phoneNumber');

    res.json({
      success: true,
      order,
      booking,
      user
    });
  } catch (err) {
    console.error('Error creating order:', err);
    res.status(500).json({
      success: false,
      message: 'Could not create order'
    });
  }
};

// Verify payment
exports.verifyPayment = async (req, res) => {
  try {
    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature
    } = req.body;

    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: 'Missing payment verification fields'
      });
    }

    // Verify payment signature (constant-time comparison)
    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body.toString())
      .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const actualBuf = Buffer.from(String(razorpay_signature), 'utf8');
    const isAuthentic =
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!isAuthentic) {
      return res.status(400).json({
        success: false,
        message: 'Invalid payment signature'
      });
    }

    const existingBooking = await Booking.findOne({
      razorpayOrderId: razorpay_order_id
    });

    if (!existingBooking) {
      return res.status(404).json({
        success: false,
        message: 'Booking not found'
      });
    }

    // Only the user who created the order (or an admin) may confirm it.
    if (
      req.user.role !== 'admin' &&
      existingBooking.user.toString() !== req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to verify this payment'
      });
    }

    // Update booking status
    const booking = await Booking.findOneAndUpdate(
      { razorpayOrderId: razorpay_order_id },
      {
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        status: 'Confirmed',
        paymentStatus: 'completed'
      },
      { new: true }
    ).populate('services');

    res.json({
      success: true,
      booking
    });
  } catch (err) {
    console.error('Error verifying payment:', err);
    res.status(500).json({
      success: false,
      message: 'Could not verify payment'
    });
  }
};

// Get payment details
exports.getPaymentDetails = async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id)
      .populate('services')
      .populate('user', 'name email phoneNumber');

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: 'Booking not found'
      });
    }

    // Check if user is authorized to view this booking.
    // `user` is populated, so compare its _id (booking.user.toString()
    // on a populated doc never equals the requester's id).
    const ownerId = booking.user && booking.user._id
      ? booking.user._id.toString()
      : null;
    if (req.user.role !== 'admin' && ownerId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this payment'
      });
    }

    res.json({
      success: true,
      booking
    });
  } catch (err) {
    console.error('Error fetching payment details:', err);
    res.status(500).json({
      success: false,
      message: 'Could not fetch payment details'
    });
  }
};
