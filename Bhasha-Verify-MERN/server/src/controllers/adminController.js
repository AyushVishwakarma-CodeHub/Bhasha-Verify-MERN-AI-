import {
  listAllUsers,
  listDeletionRequests,
  deleteUserAndAssociatedData,
} from '../services/userAdminService.js';

export const adminController = {
  getUsers: async (_req, res, next) => {
    try {
      const users = await listAllUsers();
      res.status(200).json({
        success: true,
        users,
      });
    } catch (error) {
      next(error);
    }
  },

  getDeletionRequests: async (req, res, next) => {
    try {
      const status = req.validatedQuery?.status || null;
      const requests = await listDeletionRequests(status);
      res.status(200).json({
        success: true,
        requests,
      });
    } catch (error) {
      next(error);
    }
  },

  deleteUser: async (req, res, next) => {
    try {
      const result = await deleteUserAndAssociatedData({
        targetUserId: req.body.userId,
        actingAdminId: req.user._id,
      });

      res.status(200).json({
        success: true,
        message: 'User and all associated scan data deleted successfully.',
        ...result,
      });
    } catch (error) {
      next(error);
    }
  },
};

