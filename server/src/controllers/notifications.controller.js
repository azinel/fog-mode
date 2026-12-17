import { asyncHandler } from "../utils/asyncHandler.js";

export function createNotificationsController(notificationService) {
  return {
    list: asyncHandler(async (req, res) => {
      const notifications = await notificationService.listNotifications(
        req.validated.query
      );
      res.status(200).json({ data: notifications });
    }),

    getById: asyncHandler(async (req, res) => {
      const { id } = req.validated.params;
      const notification = await notificationService.getNotificationById(id);
      res.status(200).json({ data: notification });
    }),

    retry: asyncHandler(async (req, res) => {
      const { id } = req.validated.params;
      const notification = await notificationService.retryNotification(id);
      res.status(200).json({ data: notification });
    }),
  };
}
