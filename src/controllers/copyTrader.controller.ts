import { Response } from 'express';
import { prisma } from '../prisma';
import { AuthRequest } from '../middlewares/auth';
import { logger } from '../utils/logger';
import { MarketService } from '../services/market.service';

const COIN_ALIASES: Record<string, string> = {
  SOLANA: 'SOL',
  BITCOIN: 'BTC',
  ETHEREUM: 'ETH',
  TETHER: 'USDT',
  POL: 'MATIC',
};

const normalizeCoin = (raw: string): string => {
  const upper = String(raw || 'USDT').trim().toUpperCase();
  return COIN_ALIASES[upper] || upper;
};

/** GET /api/admin/copy-traders — list all traders */
export const listCopyTraders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const traders = await (prisma as any).copyTrader.findMany({
      orderBy: { createdAt: 'asc' },
    });
    res.json({ data: traders });
  } catch (error) {
    logger.error('listCopyTraders error:', error);
    res.status(500).json({ error: 'Failed to list traders' });
  }
};

/** POST /api/admin/copy-traders — create a trader */
export const createCopyTrader = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const {
      name, avatar, roi, winRate, aum, followers, risk,
      handle, profitShare, wins, losses, trades, minStartup, isActive,
    } = req.body;

    if (!name || !roi || !winRate) {
      res.status(400).json({ error: 'name, roi, and winRate are required' });
      return;
    }

    const trader = await prisma.copyTrader.create({
      data: {
        name,
        avatar: avatar || '🤖',
        roi,
        winRate,
        aum: aum || '$1.0M',
        followers: Number(followers) || 0,
        risk: risk || 'Medium',
        handle: handle || `@${name.toLowerCase().replace(/\s+/g, '')}`,
        profitShare: profitShare || '20%',
        wins: Number(wins) || 0,
        losses: Number(losses) || 0,
        trades: Number(trades) || 0,
        minStartup: minStartup || '$0',
        isActive: isActive !== undefined ? Boolean(isActive) : true,
      },
    });
    res.status(201).json({ data: trader });
  } catch (error) {
    logger.error('createCopyTrader error:', error);
    res.status(500).json({ error: 'Failed to create trader' });
  }
};

/** PUT /api/admin/copy-traders/:id — update a trader */
export const updateCopyTrader = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const {
      name, avatar, roi, winRate, aum, followers, risk,
      handle, profitShare, wins, losses, trades, minStartup, isActive,
    } = req.body;

    const trader = await prisma.copyTrader.update({
      where: { id },
      data: {
        ...(name        !== undefined && { name }),
        ...(avatar      !== undefined && { avatar }),
        ...(roi         !== undefined && { roi }),
        ...(winRate     !== undefined && { winRate }),
        ...(aum         !== undefined && { aum }),
        ...(followers   !== undefined && { followers: Number(followers) }),
        ...(risk        !== undefined && { risk }),
        ...(handle      !== undefined && { handle }),
        ...(profitShare !== undefined && { profitShare }),
        ...(wins        !== undefined && { wins: Number(wins) }),
        ...(losses      !== undefined && { losses: Number(losses) }),
        ...(trades      !== undefined && { trades: Number(trades) }),
        ...(minStartup  !== undefined && { minStartup }),
        ...(isActive    !== undefined && { isActive: Boolean(isActive) }),
      },
    });
    res.json({ data: trader });
  } catch (error) {
    logger.error('updateCopyTrader error:', error);
    res.status(500).json({ error: 'Failed to update trader' });
  }
};

/** DELETE /api/admin/copy-traders/:id — delete a trader */
export const deleteCopyTrader = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    await prisma.copyTrader.delete({ where: { id } });
    res.json({ message: 'Trader deleted' });
  } catch (error) {
    logger.error('deleteCopyTrader error:', error);
    res.status(500).json({ error: 'Failed to delete trader' });
  }
};

/** GET /api/copy-traders — public endpoint for users */
export const publicListCopyTraders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const traders = await (prisma as any).copyTrader.findMany({
      where: { isActive: true },
      orderBy: { followers: 'desc' },
    });
    res.json({ data: traders });
  } catch (error) {
    logger.error('publicListCopyTraders error:', error);
    res.status(500).json({ error: 'Failed to fetch traders' });
  }
};

/** POST /api/copy-traders/upload-avatar — upload avatar image */
export const uploadTraderAvatar = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No image file uploaded' });
      return;
    }
    // Convert to base64 data URL so the image is stored in the database
    // and survives Render container restarts (ephemeral filesystem)
    const mime = req.file.mimetype || 'image/png';
    const base64 = req.file.buffer.toString('base64');
    const dataUrl = `data:${mime};base64,${base64}`;
    res.json({ data: { url: dataUrl } });
  } catch (error) {
    logger.error('uploadTraderAvatar error:', error);
    res.status(500).json({ error: 'Failed to upload avatar' });
  }
};

/** POST /api/copy-traders/copy — user copies a trader */
export const copyTrader = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const { traderId, amount, coin = 'USDT' } = req.body;
    const usdAmount = Number(amount);
    if (!traderId || !usdAmount || isNaN(usdAmount) || usdAmount <= 0) {
      res.status(400).json({ error: 'Valid traderId and positive USD amount required' });
      return;
    }

    const normalizedCoin = normalizeCoin(coin);
    const isStable = ['USDT', 'USDC', 'USD', 'DAI', 'BUSD'].includes(normalizedCoin);

    // Fetch live price to convert USD allocation into exact coin units
    let assetPrice = 1;
    if (!isStable) {
      const prices = await MarketService.getPrices([normalizedCoin]);
      assetPrice = prices[normalizedCoin] || 0;
      if (!assetPrice || assetPrice <= 0) {
        res.status(400).json({ error: `Live pricing is currently unavailable for ${normalizedCoin}` });
        return;
      }
    }

    const assetAmount = Math.round((usdAmount / assetPrice) * 1e8) / 1e8;

    // Atomically check wallet balance and deduct, plus create CopyTrade and Transaction
    const result = await prisma.$transaction(async (tx) => {
      const wallet = await tx.wallet.findUnique({
        where: { userId_coin: { userId, coin: normalizedCoin } },
      });
      if (!wallet || Number(wallet.balance) < assetAmount) {
        const avail = wallet ? Number(wallet.balance).toFixed(6) : '0.000000';
        throw new Error(
          `Insufficient ${normalizedCoin} balance. Required: ${assetAmount.toFixed(6)} ${normalizedCoin} ($${usdAmount.toFixed(2)}), Available: ${avail} ${normalizedCoin}`
        );
      }

      await tx.wallet.update({
        where: { userId_coin: { userId, coin: normalizedCoin } },
        data: { balance: { decrement: assetAmount } },
      });

      const copy = await tx.copyTrade.create({
        data: {
          userId,
          traderId,
          amount: assetAmount,
          status: 'ACTIVE',
        },
      });

      await tx.transaction.create({
        data: {
          userId,
          type: 'TRADE',
          category: 'COPY_TRADE',
          asset: normalizedCoin,
          amount: assetAmount,
          usdValue: usdAmount,
          status: 'COMPLETED',
          adminNote: `Copy Trade started (ID: ${copy.id})`,
        },
      });

      // Increment trader followers
      await (tx as any).copyTrader.update({
        where: { id: traderId },
        data: { followers: { increment: 1 } },
      }).catch(() => {});

      return copy;
    });

    res.status(201).json({
      data: { ...result, coin: normalizedCoin, usdValue: usdAmount },
      message: 'Copy trade started successfully',
    });
  } catch (error: any) {
    logger.error('copyTrader error:', error);
    res.status(400).json({ error: error.message || 'Failed to start copy trade' });
  }
};

/** POST /api/copy-traders/cancel/:id — cancel active copy trade */
export const cancelCopyTrade = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;
    const id = req.params.id as string;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const copy = await prisma.copyTrade.findFirst({
      where: {
        userId,
        status: 'ACTIVE',
        OR: [{ id }, { traderId: id }],
      },
    });

    if (!copy) {
      res.status(404).json({ error: 'Active copy trade not found' });
      return;
    }

    // Look up the original transaction so we refund into the exact coin used
    const originTx = await prisma.transaction.findFirst({
      where: {
        userId,
        category: 'COPY_TRADE',
        adminNote: { contains: copy.id },
      },
      orderBy: { createdAt: 'desc' },
    });
    const refundCoin = normalizeCoin(originTx?.asset || 'USDT');
    const refundUsd = originTx?.usdValue ? Number(originTx.usdValue) : undefined;

    await prisma.$transaction(async (tx) => {
      await tx.copyTrade.update({
        where: { id: copy.id },
        data: { status: 'CANCELLED' },
      });

      await tx.wallet.upsert({
        where: { userId_coin: { userId, coin: refundCoin } },
        update: { balance: { increment: copy.amount } },
        create: { userId, coin: refundCoin, balance: copy.amount },
      });

      await tx.transaction.create({
        data: {
          userId,
          type: 'TRADE',
          category: 'COPY_TRADE',
          asset: refundCoin,
          amount: copy.amount,
          usdValue: refundUsd,
          status: 'COMPLETED',
          adminNote: `Copy Trade cancelled - refunded ${copy.amount} ${refundCoin}`,
        },
      });

      await (tx as any).copyTrader.update({
        where: { id: copy.traderId },
        data: { followers: { decrement: 1 } },
      }).catch(() => {});
    });

    res.json({ message: `Copy trade cancelled and ${copy.amount} ${refundCoin} refunded` });
  } catch (error: any) {
    logger.error('cancelCopyTrade error:', error);
    res.status(500).json({ error: error.message || 'Failed to cancel copy trade' });
  }
};

/** GET /api/copy-traders/my — get user's copy trades */
export const getUserCopyTrades = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const [copies, txs] = await Promise.all([
      prisma.copyTrade.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.transaction.findMany({
        where: { userId, category: 'COPY_TRADE' },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    const enriched = copies.map((c) => {
      const match = txs.find((t) => t.adminNote?.includes(c.id));
      return {
        ...c,
        coin: match?.asset || 'USDT',
        usdValue: match?.usdValue ? Number(match.usdValue) : c.amount,
      };
    });

    res.json({ data: enriched });
  } catch (error) {
    logger.error('getUserCopyTrades error:', error);
    res.status(500).json({ error: 'Failed to fetch copy trades' });
  }
};
