const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const admin = require('../middleware/admin');
const bookingController = require('../controllers/bookingController');

// Regular user routes
// NOTE: specific routes must be registered before `/:id`, otherwise
// Express treats e.g. `/stats/summary` as a booking id.
router.get('/my-bookings', auth, bookingController.getUserBookings);
router.post('/', auth, bookingController.createBooking);

// Admin only routes
router.get('/', [auth, admin], bookingController.getAllBookings);
router.get('/stats/summary', [auth, admin], bookingController.getBookingStats);
router.get('/export/all', [auth, admin], bookingController.exportBookings);
router.get('/:id', auth, bookingController.getBookingById);
router.put('/:id/status', [auth, admin], bookingController.updateBookingStatus);
router.put('/:id', [auth, admin], bookingController.updateBooking);
router.delete('/:id', [auth, admin], bookingController.deleteBooking);

module.exports = router;