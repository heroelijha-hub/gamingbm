'use server';

import prisma from '@/lib/prisma';

/**
 * Finalizes an order after payment has been confirmed.
 * This function handles all post-payment logic:
 * - Recovering abandoned carts
 * - Sending confirmation emails (client + admin)
 * - Decrementing stock with Prisma transaction (race-condition safe)
 * - Sending low stock alerts
 * - Creating in-app notifications
 *
 * Called by:
 * - Stripe webhook (after checkout.session.completed)
 * - PayPal capture route (after successful capture)
 * - Bank transfer checkout (immediately after order creation)
 */
export async function finalizeOrder(orderId: string) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        user: true,
        orderItems: { include: { product: true } },
      },
    });

    if (!order || !order.user) {
      console.error(`[finalizeOrder] Order ${orderId} or user not found`);
      return;
    }

    const userEmail = order.user.email;

    // Parse order metadata for customer name
    let customerName = 'Client';
    if (order.destinationAddress) {
      try {
        const metadata = JSON.parse(order.destinationAddress);
        const billing = metadata?.billing;
        if (billing?.firstName) {
          customerName = `${billing.firstName} ${billing.lastName || ''}`.trim();
        }
      } catch (e) {
        // Metadata parse failed, use default name
      }
    }

    // 1. Fetch only required settings (instead of the entire Setting table)
    const settingsDb = await prisma.setting.findMany({
      where: {
        key: {
          in: [
            'CONTACT_RECEIVER_EMAIL',
            'LOW_STOCK_THRESHOLD',
            'currencySymbol',
            'currencyPosition',
            'thousandSeparator',
            'decimalSeparator',
            'TAX_INCLUDED_IN_PRICE',
            'DEFAULT_VAT_RATE',
          ],
        },
      },
      select: { key: true, value: true },
    });
    const settingsMap = settingsDb.reduce(
      (acc, s) => ({ ...acc, [s.key]: s.value }),
      {} as Record<string, string>
    );
    const adminEmail = settingsMap['CONTACT_RECEIVER_EMAIL'] || 'info@gamingbm.com';
    const threshold = parseInt(settingsMap['LOW_STOCK_THRESHOLD'] || '5', 10);
    const storeUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.gamingbm.com';

    // 2. Kick off confirmation emails immediately in parallel
    const {
      sendClientOrderConfirmation,
      sendAdminOrderNotification,
      sendLowStockAlertEmail,
    } = await import('@/lib/mailer');

    const clientEmailPromise = sendClientOrderConfirmation(
      order,
      userEmail,
      customerName
    ).then((res) => {
      if (res && res.success === false) {
        console.error(`[finalizeOrder] Client email failed for ${orderId}:`, res.error);
      }
      return res;
    });

    const adminEmailPromise = sendAdminOrderNotification(order, adminEmail, {
      name: customerName,
      email: userEmail,
    }).then((res) => {
      if (res && res.success === false) {
        console.error(`[finalizeOrder] Admin email failed for ${orderId}:`, res.error);
      }
      return res;
    });

    // 3. Recover abandoned cart concurrently
    const abandonedCartPromise = prisma.abandonedCart
      .updateMany({
        where: { email: userEmail, status: 'ABANDONED' },
        data: {
          status: 'RECOVERED',
          recoveredOrderId: order.id,
          updatedAt: new Date(),
        },
      })
      .catch((e) => {
        console.error('[finalizeOrder] Failed to mark abandoned cart as recovered', e);
      });

    // 4. In-app notification concurrently
    const notificationPromise = (async () => {
      const { createNotification } = await import('@/lib/notifications');
      const { formatPriceNumber, defaultCurrencyOptions } = await import(
        '@/lib/formatPrice'
      );
      const currencyOptions = {
        currencySymbol:
          settingsMap.currencySymbol || defaultCurrencyOptions.currencySymbol,
        currencyPosition:
          (settingsMap.currencyPosition as any) ||
          defaultCurrencyOptions.currencyPosition,
        thousandSeparator:
          settingsMap.thousandSeparator !== undefined
            ? settingsMap.thousandSeparator
            : defaultCurrencyOptions.thousandSeparator,
        decimalSeparator:
          settingsMap.decimalSeparator ||
          defaultCurrencyOptions.decimalSeparator,
        taxIncludedInPrice: settingsMap.TAX_INCLUDED_IN_PRICE === 'true',
        defaultVatRate: Number(settingsMap.DEFAULT_VAT_RATE) || 20,
      };

      await createNotification({
        isAdmin: true,
        type: 'ORDER',
        message: JSON.stringify({
          key: 'new_order_from',
          name: customerName,
          amount: formatPriceNumber(order.total, currencyOptions),
        }),
        link: `/admin/orders/${order.id}`,
      });
    })().catch((e) => {
      console.error('[finalizeOrder] Notification failed', e);
    });

    // 5. Stock decrement inside a Prisma interactive transaction (race-condition safe)
    // Collect low stock alerts and send them outside the DB transaction.
    const lowStockAlerts: Array<{
      productTitle: string;
      variationName: string | null;
      currentStock: number;
      productId: string;
    }> = [];

    const stockPromise = prisma
      .$transaction(async (tx) => {
        for (const item of order.orderItems) {
          const product = await tx.product.findUnique({
            where: { id: item.productId },
          });
          if (!product) continue;

          let currentStock: number | null = null;
          let variationName: string | null = null;

          if (item.variationId && product.variations) {
            const variations = product.variations as any[];
            const variationIndex = variations.findIndex(
              (v) => v.id === item.variationId
            );
            if (
              variationIndex !== -1 &&
              variations[variationIndex].stock !== null
            ) {
              variations[variationIndex].stock = Math.max(
                0,
                variations[variationIndex].stock - item.quantity
              );
              currentStock = variations[variationIndex].stock;
              variationName = Object.values(
                variations[variationIndex].attributes || {}
              ).join(', ');

              await tx.product.update({
                where: { id: product.id },
                data: { variations },
              });
            }
          } else if (product.stock !== null) {
            currentStock = Math.max(0, product.stock - item.quantity);
            await tx.product.update({
              where: { id: product.id },
              data: { stock: currentStock },
            });
          }

          if (currentStock !== null && currentStock <= threshold) {
            lowStockAlerts.push({
              productTitle: product.title,
              variationName,
              currentStock,
              productId: product.id,
            });
          }
        }
      })
      .catch((stockErr) => {
        console.error('[finalizeOrder] Failed to decrement stock', stockErr);
      });

    // Wait for stock transaction first so we can dispatch any low stock emails
    await stockPromise;

    const lowStockPromises = lowStockAlerts.map((alert) =>
      sendLowStockAlertEmail(
        alert.productTitle,
        alert.variationName,
        alert.currentStock,
        threshold,
        adminEmail,
        storeUrl,
        alert.productId
      ).then((res) => {
        if (res && res.success === false) {
          console.error(`[finalizeOrder] Low stock alert failed for ${alert.productId}:`, res.error);
        }
        return res;
      })
    );

    const results = await Promise.allSettled([
      clientEmailPromise,
      adminEmailPromise,
      abandonedCartPromise,
      notificationPromise,
      ...lowStockPromises,
    ]);

    for (const result of results) {
      if (result.status === 'rejected') {
        console.error(`[finalizeOrder] Post-order task rejected for ${orderId}:`, result.reason);
      }
    }
  } catch (error) {
    console.error(`[finalizeOrder] Critical error for order ${orderId}:`, error);
  }
}
