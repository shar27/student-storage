// All values are made up. Edit and restart the server.
module.exports = {
  siteName: 'Student Storage Demo',
  currency: 'GBP',

  // Price per item per month, in pence.
  items: {
    standardBox: { label: 'Standard box', pricePerMonth: 500 },
    largeBox: { label: 'Large box', pricePerMonth: 800 },
    suitcase: { label: 'Suitcase', pricePerMonth: 900 },
    bike: { label: 'Bike', pricePerMonth: 1500 },
    other: { label: 'Other', pricePerMonth: 1200, needsDescription: true },
  },
  maxQuantityPerItem: 30,

  // Minimum total per booking, in pence.
  minimumCharge: 4000,
  // A "month" is each started block of this many days between collection and return.
  daysPerMonth: 30,

  // Collection needs this much notice before the slot starts.
  noticeHours: 48,
  timeZone: 'Europe/London',

  // capacity = maximum collection bookings per slot per day.
  slots: {
    morning: { label: 'Morning (9am to 12pm)', start: '09:00', capacity: 3 },
    afternoon: { label: 'Afternoon (1pm to 5pm)', start: '13:00', capacity: 3 },
  },

  // Any email is accepted for testing. Set to '.ac.uk' to require a student address.
  studentEmailSuffix: '',
};
