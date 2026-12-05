export function createWebhookController({
  whatsappService,
  scheduleAsync = (fn) => setImmediate(fn),
}) {
  return {
    handleTwilioWhatsApp: async (req, res, next) => {
      try {
        const messageSid = req.body?.MessageSid;
        const claimed = await whatsappService.claimWebhookEvent(messageSid);

        res.set('Content-Type', 'text/xml');
        if (!claimed) {
          // Duplicate webhook delivery: acknowledge cleanly without reprocessing
          return res
            .status(200)
            .send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
        }

        const payloadSnapshot = { ...req.body };
        scheduleAsync(() => whatsappService.processIncomingMessageAsync(payloadSnapshot));

        return res
          .status(200)
          .send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
      } catch (error) {
        return next(error);
      }
    },

    getWhatsAppStatus: async (_req, res, next) => {
      try {
        const status = whatsappService.getWhatsAppStatus();
        return res.status(200).json({
          success: true,
          status,
        });
      } catch (error) {
        return next(error);
      }
    },

    simulateWhatsAppMessage: async (req, res, next) => {
      try {
        const result = await whatsappService.simulateWhatsAppScan({
          message: req.body.message,
          userId: req.user._id,
        });
        return res.status(201).json({
          success: true,
          ...result,
        });
      } catch (error) {
        return next(error);
      }
    },
  };
}
