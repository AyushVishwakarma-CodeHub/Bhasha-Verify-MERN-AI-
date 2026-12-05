import { requestAccountDeletion } from '../services/userAdminService.js';

export const userController = {
  requestDelete: async (req, res, next) => {
    try {
      const deletionRequest = await requestAccountDeletion(
        req.user._id,
        req.body?.reason
      );

      res.status(201).json({
        success: true,
        message:
          'Your account deletion request has been submitted. Your data will be removed within 72 hours.',
        request: deletionRequest,
      });
    } catch (error) {
      next(error);
    }
  },
};

