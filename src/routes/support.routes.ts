import { Router, Response } from 'express';
import { prisma } from '../prisma';
import { authenticate, AuthRequest } from '../middlewares/auth';
import { EmailService } from '../services/email.service';
import { logger } from '../utils/logger';

const router = Router();

/** POST /api/support/ticket — submit a real support ticket */
router.post('/ticket', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    const { subject, message } = req.body;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!subject?.trim() || !message?.trim()) {
      res.status(400).json({ error: 'Subject and message are required' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });

    const senderEmail = user?.email || 'unknown@user';
    await EmailService.sendSupportTicketEmail(senderEmail, subject.trim(), message.trim());

    await prisma.notification.create({
      data: {
        userId,
        title: 'Support Ticket Received',
        message: `Your support request "${subject.trim()}" has been logged. You can also chat live via Zoho SalesIQ anytime.`,
        type: 'INFO',
        isRead: false,
      },
    }).catch(() => {});

    logger.info(`Support ticket submitted by ${senderEmail}: ${subject.trim()}`);
    res.status(201).json({ success: true, message: 'Support ticket submitted successfully' });
  } catch (error) {
    logger.error('Support ticket error:', error);
    res.status(500).json({ error: 'Failed to submit support ticket' });
  }
});

export default router;
