import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { formatBooking } from "./bookingController.js";

// GET /api/analytics/customer
export async function getCustomerAnalytics(req, res, next) {
  try {
    const db = getDB();
    const bookings = db.collection("bookings");

    const [aggResult, upcomingDocs] = await Promise.all([
      bookings
        .aggregate([
          { $match: { customerId: req.user.id } },
          {
            $facet: {
              summary: [
                {
                  $group: {
                    _id: null,
                    totalBookings: { $sum: 1 },
                    activeBookings: {
                      $sum: {
                        $cond: [
                          {
                            $in: [
                              "$status",
                              ["confirmed", "preparation", "in_progress"],
                            ],
                          },
                          1,
                          0,
                        ],
                      },
                    },
                    completedBookings: {
                      $sum: {
                        $cond: [{ $eq: ["$status", "completed"] }, 1, 0],
                      },
                    },
                    pendingPaymentCount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] },
                            ],
                          },
                          1,
                          0,
                        ],
                      },
                    },
                    totalSpent: {
                      $sum: {
                        $cond: [
                          { $eq: ["$paymentStatus", "paid"] },
                          "$totalAmount",
                          0,
                        ],
                      },
                    },
                  },
                },
              ],
              statusDistribution: [
                { $group: { _id: "$status", count: { $sum: 1 } } },
                { $project: { _id: 0, status: "$_id", count: 1 } },
              ],
              monthlySpending: [
                { $match: { paymentStatus: "paid" } },
                {
                  $group: {
                    _id: {
                      $dateToString: {
                        format: "%Y-%m",
                        date: { $ifNull: ["$updatedAt", "$createdAt"] },
                      },
                    },
                    amount: { $sum: "$totalAmount" },
                    count: { $sum: 1 },
                  },
                },
                { $sort: { _id: 1 } },
                { $project: { _id: 0, month: "$_id", amount: 1, count: 1 } },
              ],
            },
          },
        ])
        .toArray(),
      bookings
        .find({
          customerId: req.user.id,
          status: { $in: ["pending", "confirmed", "preparation", "in_progress"] },
          eventDate: { $gte: new Date() },
        })
        .sort({ eventDate: 1 })
        .limit(5)
        .toArray(),
    ]);

    const facet = aggResult[0] || {};
    const rawSummary = facet.summary?.[0] || {};

    const summary = {
      totalBookings: rawSummary.totalBookings || 0,
      activeBookings: rawSummary.activeBookings || 0,
      completedBookings: rawSummary.completedBookings || 0,
      pendingPaymentCount: rawSummary.pendingPaymentCount || 0,
      totalSpent: rawSummary.totalSpent || 0,
    };

    const statusDistribution = facet.statusDistribution || [];
    const monthlySpending = facet.monthlySpending || [];
    const upcomingEvents = upcomingDocs.map((doc) => formatBooking(doc));

    res.status(200).json({
      success: true,
      data: {
        summary,
        statusDistribution,
        monthlySpending,
        upcomingEvents,
      },
    });
  } catch (error) {
    next(error);
  }
}

// GET /api/analytics/manager
export async function getManagerAnalytics(req, res, next) {
  try {
    const db = getDB();
    const packages = db.collection("packages");
    const bookings = db.collection("bookings");
    const payments = db.collection("payments");

    const [totalPackages, bookingAgg, paymentAgg] = await Promise.all([
      packages.countDocuments({
        managerId: req.user.id,
        isDeleted: { $ne: true },
      }),
      bookings
        .aggregate([
          { $match: { managerId: req.user.id } },
          {
            $facet: {
              summary: [
                {
                  $group: {
                    _id: null,
                    totalBookings: { $sum: 1 },
                    pendingRequests: {
                      $sum: {
                        $cond: [{ $eq: ["$status", "pending"] }, 1, 0],
                      },
                    },
                    activeEvents: {
                      $sum: {
                        $cond: [
                          {
                            $in: [
                              "$status",
                              ["confirmed", "preparation", "in_progress"],
                            ],
                          },
                          1,
                          0,
                        ],
                      },
                    },
                    completedEvents: {
                      $sum: {
                        $cond: [{ $eq: ["$status", "completed"] }, 1, 0],
                      },
                    },
                    awaitingPaymentCount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] },
                            ],
                          },
                          1,
                          0,
                        ],
                      },
                    },
                    awaitingPaymentAmount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] },
                            ],
                          },
                          "$totalAmount",
                          0,
                        ],
                      },
                    },
                  },
                },
              ],
              statusDistribution: [
                { $group: { _id: "$status", count: { $sum: 1 } } },
                { $project: { _id: 0, status: "$_id", count: 1 } },
              ],
              topPackages: [
                { $match: { status: { $nin: ["cancelled", "rejected"] } } },
                {
                  $group: {
                    _id: "$packageId",
                    packageName: { $first: "$packageNameSnapshot" },
                    bookingsCount: { $sum: 1 },
                    totalRevenue: {
                      $sum: {
                        $cond: [
                          { $eq: ["$paymentStatus", "paid"] },
                          "$totalAmount",
                          0,
                        ],
                      },
                    },
                  },
                },
                { $sort: { bookingsCount: -1, totalRevenue: -1 } },
                { $limit: 5 },
                {
                  $project: {
                    _id: 0,
                    packageId: "$_id",
                    packageName: 1,
                    bookingsCount: 1,
                    totalRevenue: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
      payments
        .aggregate([
          { $match: { managerId: req.user.id, status: "paid" } },
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalRevenue: { $sum: "$amount" },
                    paidTransactions: { $sum: 1 },
                  },
                },
              ],
              monthlyRevenue: [
                {
                  $group: {
                    _id: {
                      $dateToString: {
                        format: "%Y-%m",
                        date: { $ifNull: ["$paidAt", "$createdAt"] },
                      },
                    },
                    revenue: { $sum: "$amount" },
                    transactions: { $sum: 1 },
                  },
                },
                { $sort: { _id: 1 } },
                {
                  $project: {
                    _id: 0,
                    month: "$_id",
                    revenue: 1,
                    transactions: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
    ]);

    const bookingFacet = bookingAgg[0] || {};
    const bookingSummary = bookingFacet.summary?.[0] || {};
    const paymentFacet = paymentAgg[0] || {};
    const paymentTotals = paymentFacet.totals?.[0] || {};

    const summary = {
      totalPackages,
      totalBookings: bookingSummary.totalBookings || 0,
      pendingRequests: bookingSummary.pendingRequests || 0,
      activeEvents: bookingSummary.activeEvents || 0,
      completedEvents: bookingSummary.completedEvents || 0,
      awaitingPaymentCount: bookingSummary.awaitingPaymentCount || 0,
      awaitingPaymentAmount: bookingSummary.awaitingPaymentAmount || 0,
      totalRevenue: paymentTotals.totalRevenue || 0,
      paidTransactions: paymentTotals.paidTransactions || 0,
    };

    res.status(200).json({
      success: true,
      data: {
        summary,
        statusDistribution: bookingFacet.statusDistribution || [],
        monthlyRevenue: paymentFacet.monthlyRevenue || [],
        topPackages: bookingFacet.topPackages || [],
      },
    });
  } catch (error) {
    next(error);
  }
}

// GET /api/analytics/admin
export async function getAdminAnalytics(req, res, next) {
  try {
    const db = getDB();
    const userCol = db.collection("user");
    const packages = db.collection("packages");
    const categories = db.collection("categories");
    const bookings = db.collection("bookings");
    const payments = db.collection("payments");

    const [
      userRoleCounts,
      activePackages,
      activeCategories,
      bookingAgg,
      paymentAgg,
    ] = await Promise.all([
      userCol
        .aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }])
        .toArray(),
      packages.countDocuments({ isDeleted: { $ne: true }, isActive: true }),
      categories.countDocuments({ isActive: true }),
      bookings
        .aggregate([
          {
            $facet: {
              summary: [
                {
                  $group: {
                    _id: null,
                    totalBookings: { $sum: 1 },
                    completedBookings: {
                      $sum: {
                        $cond: [{ $eq: ["$status", "completed"] }, 1, 0],
                      },
                    },
                    awaitingPaymentCount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] },
                            ],
                          },
                          1,
                          0,
                        ],
                      },
                    },
                    awaitingPaymentAmount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] },
                            ],
                          },
                          "$totalAmount",
                          0,
                        ],
                      },
                    },
                  },
                },
              ],
              statusDistribution: [
                { $group: { _id: "$status", count: { $sum: 1 } } },
                { $project: { _id: 0, status: "$_id", count: 1 } },
              ],
              monthlyBookings: [
                {
                  $group: {
                    _id: {
                      $dateToString: {
                        format: "%Y-%m",
                        date: "$createdAt",
                      },
                    },
                    bookings: { $sum: 1 },
                  },
                },
                { $sort: { _id: 1 } },
                { $project: { _id: 0, month: "$_id", bookings: 1 } },
              ],
              topPackages: [
                { $match: { status: { $nin: ["cancelled", "rejected"] } } },
                {
                  $group: {
                    _id: "$packageId",
                    packageName: { $first: "$packageNameSnapshot" },
                    bookingsCount: { $sum: 1 },
                    totalRevenue: {
                      $sum: {
                        $cond: [
                          { $eq: ["$paymentStatus", "paid"] },
                          "$totalAmount",
                          0,
                        ],
                      },
                    },
                  },
                },
                { $sort: { bookingsCount: -1, totalRevenue: -1 } },
                { $limit: 5 },
                {
                  $project: {
                    _id: 0,
                    packageId: "$_id",
                    packageName: 1,
                    bookingsCount: 1,
                    totalRevenue: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
      payments
        .aggregate([
          { $match: { status: "paid" } },
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalRevenue: { $sum: "$amount" },
                    paidTransactions: { $sum: 1 },
                  },
                },
              ],
              monthlyRevenue: [
                {
                  $group: {
                    _id: {
                      $dateToString: {
                        format: "%Y-%m",
                        date: { $ifNull: ["$paidAt", "$createdAt"] },
                      },
                    },
                    revenue: { $sum: "$amount" },
                    transactions: { $sum: 1 },
                  },
                },
                { $sort: { _id: 1 } },
                {
                  $project: {
                    _id: 0,
                    month: "$_id",
                    revenue: 1,
                    transactions: 1,
                  },
                },
              ],
              topManagers: [
                {
                  $group: {
                    _id: "$managerId",
                    totalRevenue: { $sum: "$amount" },
                    paidTransactions: { $sum: 1 },
                  },
                },
                { $sort: { totalRevenue: -1 } },
                { $limit: 5 },
              ],
            },
          },
        ])
        .toArray(),
    ]);

    const users = {
      totalUsers: 0,
      customers: 0,
      managers: 0,
      admins: 0,
    };
    for (const row of userRoleCounts) {
      const count = row.count || 0;
      users.totalUsers += count;
      if (row._id === "customer") {
        users.customers = count;
      } else if (row._id === "manager") {
        users.managers = count;
      } else if (row._id === "admin") {
        users.admins = count;
      }
    }

    const bookingFacet = bookingAgg[0] || {};
    const bookingSummary = bookingFacet.summary?.[0] || {};
    const paymentFacet = paymentAgg[0] || {};
    const paymentTotals = paymentFacet.totals?.[0] || {};

    const rawTopManagers = paymentFacet.topManagers || [];
    let topManagers = [];

    if (rawTopManagers.length > 0) {
      const managerIds = rawTopManagers
        .map((m) => String(m._id))
        .filter(Boolean);
      const managerObjectIds = managerIds
        .filter((id) => ObjectId.isValid(id))
        .map((id) => new ObjectId(id));

      const managerDocs = await userCol
        .find(
          {
            $or: [
              ...(managerObjectIds.length
                ? [{ _id: { $in: managerObjectIds } }]
                : []),
              { _id: { $in: managerIds } },
              { id: { $in: managerIds } },
            ],
          },
          { projection: { name: 1, businessName: 1, id: 1 } }
        )
        .toArray();

      const managerMap = {};
      for (const u of managerDocs) {
        managerMap[String(u._id)] = u;
        if (u.id) {
          managerMap[String(u.id)] = u;
        }
      }

      topManagers = rawTopManagers.map((m) => {
        const managerId = String(m._id);
        const userDoc = managerMap[managerId];
        return {
          managerId,
          name: userDoc?.name || "",
          businessName: userDoc?.businessName || "",
          totalRevenue: m.totalRevenue || 0,
          paidTransactions: m.paidTransactions || 0,
        };
      });
    }

    const summary = {
      activePackages,
      activeCategories,
      totalBookings: bookingSummary.totalBookings || 0,
      completedBookings: bookingSummary.completedBookings || 0,
      awaitingPaymentCount: bookingSummary.awaitingPaymentCount || 0,
      awaitingPaymentAmount: bookingSummary.awaitingPaymentAmount || 0,
      totalRevenue: paymentTotals.totalRevenue || 0,
      paidTransactions: paymentTotals.paidTransactions || 0,
    };

    res.status(200).json({
      success: true,
      data: {
        users,
        summary,
        statusDistribution: bookingFacet.statusDistribution || [],
        monthlyRevenue: paymentFacet.monthlyRevenue || [],
        monthlyBookings: bookingFacet.monthlyBookings || [],
        topPackages: bookingFacet.topPackages || [],
        topManagers,
      },
    });
  } catch (error) {
    next(error);
  }
}
