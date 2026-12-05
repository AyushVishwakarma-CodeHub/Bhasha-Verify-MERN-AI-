import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Scan } from '../models/Scan.js';
import { DeletionRequest } from '../models/DeletionRequest.js';
import { AppError } from '../utils/AppError.js';

/**
 * Records an isolated DPDP Act deletion request without touching the scans collection.
 */
export async function requestAccountDeletion(userId, reason) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User account not found', 404, 'USER_NOT_FOUND');
  }

  const existingPending = await DeletionRequest.findOne({
    userId: user._id,
    status: 'pending',
  });
  if (existingPending) {
    throw new AppError(
      'A pending account deletion request already exists',
      409,
      'DELETION_ALREADY_REQUESTED'
    );
  }

  const deletionRequest = await DeletionRequest.create({
    userId: user._id,
    userEmail: user.email,
    reason: reason || 'User requested account deletion (DPDP Act)',
    status: 'pending',
    requestedAt: new Date(),
  });

  user.accountStatus = 'deletion_requested';
  await user.save();

  return deletionRequest;
}

/**
 * Lists all users with aggregated scan counts and last activity timestamp.
 */
export async function listAllUsers() {
  const users = await User.find().sort({ createdAt: -1 }).lean();

  const scanStats = await Scan.aggregate([
    { $match: { userId: { $ne: null } } },
    {
      $group: {
        _id: '$userId',
        scanCount: { $sum: 1 },
        lastActive: { $max: '$scannedAt' },
      },
    },
  ]);

  const statsMap = new Map(
    scanStats.map((item) => [item._id.toString(), item])
  );

  return users.map((u) => {
    const stat = statsMap.get(u._id.toString());
    return {
      id: u._id,
      fullName: u.fullName,
      email: u.email,
      role: u.role,
      authProvider: u.authProvider,
      accountStatus: u.accountStatus,
      createdAt: u.createdAt,
      scanCount: stat ? stat.scanCount : 0,
      lastActive: stat ? stat.lastActive : null,
    };
  });
}

/**
 * Lists deletion requests separately from scan records.
 */
export async function listDeletionRequests(status = null) {
  const filter = status ? { status } : {};
  const requests = await DeletionRequest.find(filter)
    .populate('userId', 'fullName email role accountStatus createdAt')
    .sort({ requestedAt: -1 })
    .lean();

  return requests.map((req) => ({
    id: req._id,
    userId: req.userId?._id || req.userId,
    fullName: req.userId?.fullName || null,
    email: req.userEmail,
    reason: req.reason,
    status: req.status,
    requestedAt: req.requestedAt,
    resolvedAt: req.resolvedAt,
    userCreatedAt: req.userId?.createdAt || null,
  }));
}

/**
 * Permanently deletes a target user and all their scans while protecting the last active admin.
 */
export async function deleteUserAndAssociatedData({ targetUserId, actingAdminId }) {
  const targetUser = await User.findById(targetUserId);
  if (!targetUser) {
    throw new AppError('Target user not found', 404, 'USER_NOT_FOUND');
  }

  if (targetUser.role === 'admin' && targetUser.accountStatus !== 'suspended') {
    const activeAdminCount = await User.countDocuments({
      role: 'admin',
      accountStatus: { $ne: 'suspended' },
    });

    if (activeAdminCount <= 1) {
      throw new AppError(
        'Cannot delete the last active administrator account',
        409,
        'LAST_ADMIN_PROTECTED'
      );
    }
  }

  const executeDeletion = async (session = null) => {
    const opts = session ? { session } : {};

    const scanDeleteResult = await Scan.deleteMany(
      { userId: targetUser._id },
      opts
    );

    await DeletionRequest.updateMany(
      { userId: targetUser._id, status: 'pending' },
      {
        $set: {
          status: 'completed',
          resolvedAt: new Date(),
          resolvedBy: actingAdminId,
        },
      },
      opts
    );

    await User.deleteOne({ _id: targetUser._id }, opts);

    return {
      deletedUserId: targetUser._id.toString(),
      deletedScanCount: scanDeleteResult.deletedCount || 0,
    };
  };

  // Use multi-document MongoDB transaction when supported (replica sets / Atlas);
  // gracefully fall back on standalone test servers that reject transactions (code 20).
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await executeDeletion(session);
    });
    return result;
  } catch (error) {
    if (error?.code === 20 || /replica set|mongos/i.test(error?.message || '')) {
      return executeDeletion(null);
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

