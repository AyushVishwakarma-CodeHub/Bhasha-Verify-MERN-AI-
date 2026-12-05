import { cleanupTempFile, verifyAudioMagicBytes } from '../middleware/upload.js';
import { AppError } from '../utils/AppError.js';

export function createScanController({ scanService, transcriptionService }) {
  return {
    scanText: async (req, res, next) => {
      try {
        const result = await scanService.executeScanPipeline({
          message: req.body.message,
          source: 'text',
          userId: req.user._id,
          useLite: Boolean(req.body.useLite),
        });

        res.status(201).json({
          success: true,
          scan: result,
        });
      } catch (error) {
        next(error);
      }
    },

    scanAudio: async (req, res, next) => {
      const filePath = req.file?.path;
      try {
        if (!filePath) {
          throw new AppError('Audio file is required', 400, 'AUDIO_REQUIRED');
        }

        const detected = await verifyAudioMagicBytes(filePath);
        const transcription = await transcriptionService.transcribe(
          filePath,
          detected.mime
        );

        const result = await scanService.executeScanPipeline({
          message: transcription.text,
          source: 'audio',
          userId: req.user._id,
          transcription: transcription.text,
          transcriptionMeta: transcription,
        });

        res.status(201).json({
          success: true,
          scan: result,
        });
      } catch (error) {
        next(error);
      } finally {
        await cleanupTempFile(filePath);
      }
    },

    getHistory: async (req, res, next) => {
      try {
        const { page, limit, riskLevel, source } = req.validatedQuery;
        const data = await scanService.listUserScans({
          userId: req.user._id,
          page,
          limit,
          riskLevel,
          source,
        });

        res.status(200).json({
          success: true,
          ...data,
        });
      } catch (error) {
        next(error);
      }
    },

    getById: async (req, res, next) => {
      try {
        const scan = await scanService.getScanById({
          scanId: req.params.id,
          requesterId: req.user._id,
          requesterRole: req.user.role,
        });

        res.status(200).json({
          success: true,
          scan,
        });
      } catch (error) {
        next(error);
      }
    },

    getAnalytics: async (req, res, next) => {
      try {
        const scope = req.validatedQuery?.scope || 'personal';
        if (scope === 'global' && req.user.role !== 'admin') {
          throw new AppError(
            'Administrator access required for global analytics',
            403,
            'FORBIDDEN'
          );
        }

        const analytics = await scanService.getAnalytics({
          userId: scope === 'global' ? null : req.user._id,
        });

        res.status(200).json({
          success: true,
          scope,
          analytics,
        });
      } catch (error) {
        next(error);
      }
    },
  };
}

