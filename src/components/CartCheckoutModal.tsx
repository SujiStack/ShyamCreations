import React, { useState, useEffect, useMemo, useRef } from 'react';
import { CartItem, CustomerAccount, HennaBooking } from '../types';
import { STUDIO_INFO } from '../data/mockData';
import {
  insertSupabaseJewelleryCustomer,
  insertSupabaseJewelleryBooking,
  decrementProductStockInDb,
  insertSupabasePayment,
} from '../lib/supabaseService';
import { initiateRazorpayPayment } from '../lib/razorpay';
import { sendBookingConfirmationEmails, EmailSendResult } from '../lib/emailService';
import { openPrintableReceipt } from '../lib/receipt';
import {
  calcMixedBag,
  formatINR,
  rentalDaysBetween,
  SECURITY_DEPOSIT_NOTE,
} from '../lib/rentalCalc';
import DateInputDDMMYY from './DateInputDDMMYY';
import { formatDateDDMMYY } from '../lib/dateFormat';
import { ProductImage } from './ProductImage';

interface CartCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  cartItems: CartItem[];
  customerUser?: CustomerAccount | null;
  onClearCart: () => void;
  onDecrementStock?: (productId: string, quantity: number) => Promise<void>;
  onAddOrder?: (order: HennaBooking) => Promise<{ success: boolean; isConfigured: boolean; error?: string }>;
  onViewOrders?: () => void;
}

const TAMIL_NADU_PIN_PREFIXES = ['60', '61', '62', '63', '64'];

function calcShippingFee(state: string, pincode: string): number {
  const digits = (pincode || '').replace(/[^0-9]/g, '');
  const isTNPIN = digits.length >= 2 && TAMIL_NADU_PIN_PREFIXES.includes(digits.slice(0, 2));
  if (isTNPIN) return 60;
  return 150;
}

export const CartCheckoutModal: React.FC<CartCheckoutModalProps> = ({
  isOpen,
  onClose,
  cartItems,
  customerUser = null,
  onClearCart,
  onDecrementStock,
  onAddOrder,
  onViewOrders,
}) => {
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [customerEmail, setCustomerEmail] = useState<string>('');
  const [emailStatus, setEmailStatus] = useState<EmailSendResult | null>(null);
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [deliveryState, setDeliveryState] = useState<string>('Tamil Nadu');
  const [deliveryPincode, setDeliveryPincode] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [rentalFromDate, setRentalFromDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [rentalToDate, setRentalToDate] = useState<string>(() => new Date(Date.now() + 2 * 86400000).toISOString().split('T')[0]);
  // Inclusive rental length in days, derived from the from/to dates.
  const rentalRangeDays = rentalDaysBetween(rentalFromDate, rentalToDate);
  const rentalDays = Math.max(1, rentalRangeDays || 1);
  const [confirmedReceipt, setConfirmedReceipt] = useState<{
    ref: string;
    itemsSummary: string;
    itemCount: number;
    clientName: string;
    phone: string;
    clientEmail: string;
    deliveryAddress: string;
    deliveryState: string;
    deliveryPincode: string;
    subtotal: string;
    shippingFee: string;
    totalAmount: string;
    transactionId: string;
    securityDeposit?: string;
    rentalBreakdown?: string;
  } | null>(null);

  const AUTO_CLOSE_SECONDS = 10;
  const [autoCloseIn, setAutoCloseIn] = useState<number>(AUTO_CLOSE_SECONDS);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (customerUser) {
      if (customerUser.name) setCustomerName(customerUser.name);
      if (customerUser.phone) setCustomerPhone(customerUser.phone);
      if (customerUser.email) setCustomerEmail(customerUser.email);
    }
  }, [customerUser]);

  // Auto-close the Order Success card a few seconds after payment.
  // The user can still download the receipt / chat on WhatsApp before it closes,
  // or dismiss it early via the ✕ button.
  useEffect(() => {
    if (!confirmedReceipt) {
      setAutoCloseIn(AUTO_CLOSE_SECONDS);
      return;
    }
    setAutoCloseIn(AUTO_CLOSE_SECONDS);
    const startedAt = Date.now();
    const interval = setInterval(() => {
      const remaining = Math.max(0, AUTO_CLOSE_SECONDS - Math.floor((Date.now() - startedAt) / 1000));
      setAutoCloseIn(remaining);
    }, 500);
    const timeout = setTimeout(() => {
      setConfirmedReceipt(null);
      setEmailStatus(null);
      onCloseRef.current();
    }, AUTO_CLOSE_SECONDS * 1000);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [confirmedReceipt]);

  // NOTE: do not return null here — all hooks must run on every render.
  // The early return happens right before the JSX below.

  // Sale items: full price. Rental items: per-day rent × rentalDays, plus
  // 40% of the original price as a refundable security deposit.
  const hasRentalItems = cartItems.some((i) => i.product.type === 'Rental');
  const saleSubtotal = cartItems
    .filter((i) => i.product.type !== 'Rental')
    .reduce((sum, item) => sum + (parseInt((item.product.price || '₹2,500').replace(/[^0-9]/g, ''), 10) || 2500) * item.quantity, 0);
  const shippingFeeNum = calcShippingFee(deliveryState, deliveryPincode);
  const bagCalc = calcMixedBag({
    saleSubtotal,
    rentalItems: cartItems
      .filter((i) => i.product.type === 'Rental')
      .map((i) => ({ originalPrice: i.product.price, rentalPricePerDay: i.product.rentalPriceDay || '₹0/day', qty: i.quantity })),
    rentalDays,
    shipping: shippingFeeNum,
  });
  const subtotal = bagCalc.subtotal; // sale + rental (excl. deposit & shipping)
  const securityDepositNum = bagCalc.securityDeposit;
  const grandTotal = bagCalc.grandTotal;

  const handleRazorpayCheckout = async () => {
    setFormError(null);

    if (cartItems.length === 0) {
      setFormError('Your shopping bag is empty.');
      return;
    }
    if (!customerName.trim()) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!customerPhone.trim() || customerPhone.trim().length < 10) {
      setFormError('Please enter a valid 10-digit mobile / WhatsApp number.');
      return;
    }
    if (!customerEmail.trim() || !customerEmail.trim().includes('@')) {
      setFormError('Please enter a valid email address — the order confirmation & receipt will be sent to this email.');
      return;
    }
    if (!customerAddress.trim() || customerAddress.trim().length < 8) {
      setFormError('Please enter full delivery address (Door No, Street, Area, City).');
      return;
    }
    if (!deliveryState.trim()) {
      setFormError('Please enter the delivery State.');
      return;
    }
    if (!deliveryPincode.trim()) {
      setFormError('Please enter the delivery Pincode.');
      return;
    }
    // Guard: never let a rental check out at ₹0/day rent.
    const invalidRental = cartItems.find(
      (i) => i.product.type === 'Rental' && (parseInt((i.product.rentalPriceDay || '').replace(/[^0-9]/g, ''), 10) || 0) <= 0
    );
    if (invalidRental) {
      setFormError(`Rental price is not set for ${invalidRental.product.name}. Please remove it or WhatsApp the studio to book this rental.`);
      return;
    }
    if (hasRentalItems) {
      if (!rentalFromDate || !rentalToDate) {
        setFormError('Please select both the rental From and To dates.');
        return;
      }
      if (rentalRangeDays < 1) {
        setFormError('The rental To date cannot be before the From date.');
        return;
      }
    }

    setIsSubmitting(true);
    const refCode = `BAG-${Math.floor(100000 + Math.random() * 900000)}`;
    const itemsSummary = cartItems.map((i) => `${i.product.name} (x${i.quantity})`).join(', ');

    try {
      const paymentResult = await initiateRazorpayPayment({
        bookingRef: refCode,
        orderType: 'jewellery_bag',
        amount: grandTotal,
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        customerPhone: customerPhone.trim(),
        serviceOrProductName: hasRentalItems
          ? `Shopping Bag (Rental ${bagCalc.days} days): ${itemsSummary} — Rental ${formatINR(bagCalc.rentalTotal)} + Deposit ${formatINR(securityDepositNum)}`
          : `Shopping Bag: ${itemsSummary}`,
        notes: `${hasRentalItems ? `Rental ${bagCalc.days} days, deposit ${formatINR(securityDepositNum)} refundable after safe return. ` : ''}Delivery Address: ${customerAddress.trim()}, State: ${deliveryState.trim()}, Pincode: ${deliveryPincode.trim()}`,
        jewelleryId: cartItems[0]?.productId,
        deliveryAddress: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`,
        itemsToDecrement: cartItems.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        shippingFee: shippingFeeNum === 0 ? 'FREE' : `₹${shippingFeeNum}`,
        startDate: hasRentalItems ? rentalFromDate : undefined,
        endDate: hasRentalItems ? rentalToDate : undefined,
        durationDays: hasRentalItems ? bagCalc.days : undefined,
      });

      if (!paymentResult.success) {
        setIsSubmitting(false);
        setFormError(paymentResult.error || 'Payment was cancelled or failed. Please retry.');
        return;
      }

      // Clear the cart IMMEDIATELY (synchronously persisted) before the slow
      // DB writes — even if the tab dies later, the paid cart won't come back.
      onClearCart();

      const verifiedTxnId = paymentResult.razorpay_payment_id || `RZP-PAY-${Date.now()}`;
      const formattedSubtotal = `₹${subtotal.toLocaleString('en-IN')}`;
      const formattedShipping = shippingFeeNum === 0 ? 'FREE' : `₹${shippingFeeNum}`;
      const formattedTotal = `₹${grandTotal.toLocaleString('en-IN')}`;
      const formattedDeposit = formatINR(securityDepositNum);
      // Customer-facing — no original amount shown (calculation only).
      const rentalBreakdown = hasRentalItems
        ? `Rental ${formatDateDDMMYY(rentalFromDate)} → ${formatDateDDMMYY(rentalToDate)} (${bagCalc.days} days): rental ${formatINR(bagCalc.rentalTotal)} + security deposit ${formattedDeposit} (refundable after safe return)`
        : '';
      // Internal studio record (DB notes only).
      const rentalBreakdownInternal = hasRentalItems
        ? `Original total ${formatINR(bagCalc.originalTotal)} | ${rentalBreakdown}`
        : '';
      const startDateIso = hasRentalItems ? rentalFromDate : new Date().toISOString().split('T')[0];
      const endDateIso = hasRentalItems ? rentalToDate : startDateIso;
      const rentalDailySummary = cartItems
        .filter((i) => i.product.type === 'Rental')
        .map((i) => `${i.product.name} ${i.product.rentalPriceDay || ''}`)
        .join(', ');

      // Save into Supabase 'jewellery_customers' table
      await insertSupabaseJewelleryCustomer({
        orderRef: refCode,
        customerName: customerName.trim(),
        phone: customerPhone.trim(),
        whatsapp: customerPhone.trim(),
        email: customerEmail.trim(),
        deliveryAddress: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`,
        productName: `Shopping Bag: ${itemsSummary}`,
        jewelleryId: cartItems[0]?.productId || 'bag-items',
        itemPrice: formattedSubtotal,
        shippingFee: formattedShipping,
        totalAmount: formattedTotal,
        paymentMethod: 'Razorpay (Online Payment)',
        upiTransactionId: verifiedTxnId,
        paymentStatus: 'Paid',
        orderStatus: 'Processing',
        notes: `${rentalBreakdownInternal ? rentalBreakdownInternal + ' | ' : ''}${hasRentalItems ? SECURITY_DEPOSIT_NOTE + ' | ' : ''}Bag items: ${itemsSummary} | Address: ${customerAddress.trim()} | State: ${deliveryState.trim()} | Pincode: ${deliveryPincode.trim()}`,
      });

      // Save into Supabase 'jewellery_bookings' table
      await insertSupabaseJewelleryBooking({
        bookingRef: refCode,
        clientName: customerName.trim(),
        phone: customerPhone.trim(),
        email: customerEmail.trim(),
        productName: `Bag: ${itemsSummary}`,
        jewelleryId: cartItems[0]?.productId || 'bag-items',
        bookingType: hasRentalItems ? 'Rental' : 'Purchase',
        startDate: startDateIso,
        endDate: endDateIso,
        durationDays: hasRentalItems ? bagCalc.days : 1,
        dailyRate: hasRentalItems ? rentalDailySummary : undefined,
        depositAmount: hasRentalItems ? formattedDeposit : '₹0',
        totalPrice: formattedTotal,
        location: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`,
        paymentStatus: 'Paid',
        paymentMethod: 'Razorpay (Online Payment)',
        transactionId: verifiedTxnId,
        status: 'Confirmed',
        notes: `${rentalBreakdownInternal ? rentalBreakdownInternal + ' | ' : ''}${hasRentalItems ? SECURITY_DEPOSIT_NOTE + ' | ' : ''}Bag checkout (${cartItems.length} items). Rental period: ${formatDateDDMMYY(startDateIso)} to ${formatDateDDMMYY(endDateIso)}. Address: ${customerAddress.trim()}`,
      });

      // Decrement stock for every product in cart
      for (const item of cartItems) {
        await decrementProductStockInDb(item.productId, item.quantity);
        if (onDecrementStock) {
          await onDecrementStock(item.productId, item.quantity);
        }
      }

      // Add to local HennaBooking/Orders tracker
      const newOrder: HennaBooking = {
        id: `bag-order-${Date.now()}`,
        ref: refCode,
        serviceCategory: 'Jewellery Rental & Sale',
        serviceName: itemsSummary,
        date: new Date().toISOString().split('T')[0],
        timeSlot: 'Express Courier Dispatch',
        location: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`,
        clientName: customerName.trim(),
        clientEmail: customerEmail.trim(),
        phone: customerPhone.trim(),
        wa: customerPhone.trim(),
        deliveryAddress: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`,
        shippingFee: formattedShipping,
        specialRequests: `${rentalBreakdown ? rentalBreakdown + ' | ' : ''}${hasRentalItems ? SECURITY_DEPOSIT_NOTE + ' | ' : ''}Bag ${hasRentalItems ? 'Rental' : 'Purchase'}: ${itemsSummary}`,
        status: 'Confirmed',
        type: 'jewellery',
        paymentStatus: 'Paid',
        paymentAmount: formattedTotal, totalPrice: formattedTotal,
        paymentMethod: 'Razorpay (Online Payment)',
        transactionId: verifiedTxnId,
      };

      if (onAddOrder) {
        await onAddOrder(newOrder);
      }

      const deliveryAddressFull = `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`;
      setConfirmedReceipt({
        ref: refCode,
        itemsSummary,
        itemCount: cartItems.length,
        clientName: customerName.trim(),
        phone: customerPhone.trim(),
        clientEmail: customerEmail.trim(),
        deliveryAddress: customerAddress.trim(),
        deliveryState: deliveryState.trim(),
        deliveryPincode: deliveryPincode.trim(),
        subtotal: formattedSubtotal,
        shippingFee: formattedShipping,
        totalAmount: formattedTotal,
        transactionId: verifiedTxnId,
        securityDeposit: hasRentalItems ? formattedDeposit : undefined,
        rentalBreakdown,
      });

      // Send the same booking confirmation email (EmailJS) as the Mehandi flow
      const emailRes = await sendBookingConfirmationEmails({
        ref: refCode,
        clientName: customerName.trim(),
        clientEmail: customerEmail.trim(),
        clientPhone: customerPhone.trim(),
        clientWa: customerPhone.trim(),
        serviceName: `Shopping Bag: ${itemsSummary}`,
        serviceCategory: 'Jewellery Rental & Sale',
        date: startDateIso,
        timeSlot: hasRentalItems ? `Express Courier — Rental ${bagCalc.days} days` : 'Express Courier — Dispatch',
        location: deliveryAddressFull,
        specialRequests: `${rentalBreakdown ? rentalBreakdown + ' | ' : ''}${hasRentalItems ? SECURITY_DEPOSIT_NOTE + ' | ' : ''}Address: ${deliveryAddressFull}`,
        type: 'jewellery',
        paymentStatus: 'Paid',
        paymentAmount: formattedTotal,
        paymentMethod: 'Razorpay (Online Payment)',
        transactionId: verifiedTxnId,
        receipt: {
          title: 'Jewellery Order Receipt',
          ref: refCode,
          date: formatDateDDMMYY(startDateIso),
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          address: deliveryAddressFull,
          items: [
            { label: `Shopping Bag (${cartItems.length} items)`, value: formattedSubtotal },
            { label: 'Items', value: itemsSummary },
            ...(hasRentalItems && rentalBreakdown ? [{ label: 'Rental Breakdown', value: rentalBreakdown }] : []),
          ],
          summary: [
            ...(hasRentalItems ? [{ label: 'Security Deposit (refundable)', value: formattedDeposit }] : []),
            { label: 'Shipping Charges', value: formattedShipping },
          ],
          totalLabel: 'Grand Total',
          totalAmount: formattedTotal,
          paymentMethod: 'Razorpay (Online Payment)',
          paymentStatus: 'Paid',
          transactionId: verifiedTxnId,
          notes: hasRentalItems ? `Rental Period: ${formatDateDDMMYY(startDateIso)} to ${formatDateDDMMYY(endDateIso)} (${bagCalc.days} days)` : SECURITY_DEPOSIT_NOTE,
        },
      });
      setEmailStatus(emailRes);
    } catch (err: any) {
      console.error('Razorpay bag checkout error:', err);
      setFormError(err?.message || 'Failed to complete Razorpay payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const downloadBagReceipt = () => {
    if (!confirmedReceipt) return;
    const items = [
      { label: `Shopping Bag (${confirmedReceipt.itemCount} items)`, value: confirmedReceipt.subtotal },
      { label: 'Items', value: confirmedReceipt.itemsSummary },
    ];
    if (confirmedReceipt.securityDeposit) {
      items.push({ label: 'Security Deposit (refundable)', value: confirmedReceipt.securityDeposit });
    }
    if (confirmedReceipt.rentalBreakdown) {
      items.push({ label: 'Rental Breakdown', value: confirmedReceipt.rentalBreakdown });
    }
    openPrintableReceipt({
      title: 'Jewellery Order Receipt',
      ref: confirmedReceipt.ref,
      date: formatDateDDMMYY(new Date().toISOString().split('T')[0]),
      customerName: confirmedReceipt.clientName,
      customerPhone: confirmedReceipt.phone,
      customerEmail: confirmedReceipt.clientEmail,
      address: `${confirmedReceipt.deliveryAddress}, ${confirmedReceipt.deliveryState} - ${confirmedReceipt.deliveryPincode}`,
      items,
      summary: [{ label: 'Shipping Charges', value: confirmedReceipt.shippingFee }],
      totalLabel: 'Grand Total',
      totalAmount: confirmedReceipt.totalAmount,
      paymentMethod: 'Razorpay (Online Payment)',
      paymentStatus: 'Paid',
      transactionId: confirmedReceipt.transactionId,
      notes: confirmedReceipt.rentalBreakdown || SECURITY_DEPOSIT_NOTE,
    });
  };

  const openWhatsAppBagReceipt = () => {
    if (!confirmedReceipt) return;
    const cleanPhone = STUDIO_INFO.whatsapp.replace(/[^0-9]/g, '');
    const rentalLine = confirmedReceipt.securityDeposit
      ? `\n🔁 *Rental:* ${confirmedReceipt.rentalBreakdown}\n🛡️ *Security Deposit (refundable after safe return):* ${confirmedReceipt.securityDeposit}`
      : '';
    const message = `Hello Shyam Creations Studio! I have placed an order for my Shopping Bag on your website:\n\n🛍️ *Order Ref:* ${confirmedReceipt.ref}\n👑 *Items:* ${confirmedReceipt.itemsSummary}\n💰 *Items Subtotal / Rental:* ${confirmedReceipt.subtotal}${rentalLine}\n🚚 *Shipping Charges:* ${confirmedReceipt.shippingFee}\n💵 *Grand Total:* ${confirmedReceipt.totalAmount}\n📲 *Verified Txn ID:* ${confirmedReceipt.transactionId}\n\n👤 *Customer Name:* ${confirmedReceipt.clientName}\n📞 *Phone:* ${confirmedReceipt.phone}\n📍 *Delivery Address:* ${confirmedReceipt.deliveryAddress}, ${confirmedReceipt.deliveryState} - ${confirmedReceipt.deliveryPincode}\n\nPlease confirm dispatch. Thank you!`;
    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank');
  };

  const shippingNote = useMemo(() => {
    const digits = deliveryPincode.replace(/[^0-9]/g, '');
    const isTNPIN = digits.length >= 2 && TAMIL_NADU_PIN_PREFIXES.includes(digits.slice(0, 2));
    if (isTNPIN) {
      return 'Tamil Nadu pincode — Shipping charge: ₹60';
    }
    return 'Outside Tamil Nadu pincode — shipping charge: ₹150';
  }, [deliveryState, deliveryPincode]);

  if (!isOpen && !confirmedReceipt) return null;

  return (
    <div
      id="cart-checkout-modal-overlay"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 md:p-6 animate-in fade-in duration-200 overflow-y-auto"
    >
      {confirmedReceipt ? (
        <div className="bg-[var(--sc-bg-soft)] rounded-3xl p-6 md:p-8 max-w-lg w-full border border-[var(--sc-emerald)] shadow-2xl space-y-6 relative text-center max-h-[92vh] overflow-y-auto">
          <button
            type="button"
            onClick={() => { setConfirmedReceipt(null); setEmailStatus(null); onClose(); }}
            className="absolute top-4 right-4 w-9 h-9 rounded-full bg-[var(--sc-accent-warm)] hover:bg-[var(--sc-border)] text-[var(--sc-text)] flex items-center justify-center transition-colors cursor-pointer"
            title="Close"
            aria-label="Close"
          >
            <span className="material-symbols-outlined text-lg leading-none">close</span>
          </button>
          <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto shadow-inner">
            <span className="material-symbols-outlined text-3xl">check_circle</span>
          </div>

          <div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--sc-emerald-dark)] bg-[var(--sc-emerald)]/10 px-3 py-1 rounded-full">
              Order Ref: {confirmedReceipt.ref}
            </span>
            <h2 className="font-serif text-2xl font-bold text-[var(--sc-text)] mt-2">
              Bag Order Placed Successfully!
            </h2>
            <p className="text-xs text-[var(--sc-text-dim)] mt-1">
              Your jewellery pieces have been reserved and registered for express dispatch.
            </p>
          </div>

          {/* Receipt Summary Box */}
          <div className="bg-[var(--sc-surface)] p-4 rounded-2xl border border-[var(--sc-border)]/40 text-left space-y-3 text-xs">
            <div className="border-b border-[var(--sc-border)] pb-2">
              <p className="text-[11px] text-[var(--sc-text-dim)]">Ordered Items ({confirmedReceipt.itemCount}):</p>
              <p className="font-serif font-bold text-[var(--sc-text)] text-sm mt-0.5">
                {confirmedReceipt.itemsSummary}
              </p>
            </div>

            <div className="space-y-2 text-[var(--sc-text-dim)]">
              <div className="flex justify-between">
                <span>Subtotal / Rental:</span>
                <span className="font-bold text-[var(--sc-text)]">{confirmedReceipt.subtotal}</span>
              </div>
              {confirmedReceipt.securityDeposit && (
                <>
                  <div className="flex justify-between">
                    <span>Security Deposit (refundable):</span>
                    <span className="font-bold text-[var(--sc-emerald-dark)]">{confirmedReceipt.securityDeposit}</span>
                  </div>
                  <p className="text-[11px]">{SECURITY_DEPOSIT_NOTE}</p>
                </>
              )}
              <div className="flex justify-between">
                <span>Shipping Charges:</span>
                <span className="font-bold text-[var(--sc-emerald-dark)]">{confirmedReceipt.shippingFee}</span>
              </div>
              <div className="flex justify-between border-t border-[var(--sc-border)] pt-1.5 font-bold text-sm text-[var(--sc-text)]">
                <span>Grand Total:</span>
                <span className="text-[var(--sc-emerald-dark)]">{confirmedReceipt.totalAmount}</span>
              </div>
              <div className="flex justify-between pt-1 text-[11px] text-[var(--sc-text-dim)]">
                <span>Payment ID:</span>
                <span className="font-mono font-bold text-[var(--sc-text)]">{confirmedReceipt.transactionId}</span>
              </div>
            </div>

            <div className="bg-[var(--sc-accent-warm)] p-3 rounded-xl border border-[var(--sc-border)]/30 space-y-1 text-[11px]">
              <p className="font-bold text-[var(--sc-text)]">Deliver To:</p>
              <p className="font-semibold text-[var(--sc-emerald-dark)]">{confirmedReceipt.clientName} ({confirmedReceipt.phone})</p>
              <p className="text-[var(--sc-text-dim)]">{confirmedReceipt.deliveryAddress}, {confirmedReceipt.deliveryState} - {confirmedReceipt.deliveryPincode}</p>
            </div>
          </div>

          {/* Email Confirmation Banner */}
          <div className={`p-3.5 border rounded-2xl text-[11px] text-left space-y-1.5 shadow-xs ${
            emailStatus?.clientEmailSent ? 'bg-emerald-50 border-emerald-200/80 text-emerald-900' : 'bg-amber-50 border-amber-200/80 text-amber-900'
          }`}>
            <div className="flex items-center justify-between font-bold">
              <div className="flex items-center gap-1.5">
                <span className="material-symbols-outlined text-base">mark_email_read</span>
                <span>Email Dispatch Status</span>
              </div>
              <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold ${
                emailStatus?.clientEmailSent ? 'bg-emerald-200/80 text-emerald-900' : 'bg-amber-200/80 text-amber-900'
              }`}>
                {emailStatus?.clientEmailSent ? '✓ Delivered' : '⚠️ Pending'}
              </span>
            </div>
            <p className="text-[10px] leading-snug">
              • Customer ({confirmedReceipt.clientEmail}): {
                emailStatus?.clientEmailSent ? (
                  <strong className="text-emerald-900">✓ Sent via EmailJS</strong>
                ) : (
                  <strong className="text-amber-900">⚠️ {emailStatus?.error || 'Dispatch check required'}</strong>
                )
              }
            </p>
          </div>

          {/* Auto-close countdown */}
          <div className="flex items-center gap-2 px-1">
            <span className="material-symbols-outlined text-sm text-[var(--sc-text-dim)]">timer</span>
            <div className="flex-1 h-1.5 bg-[var(--sc-border)]/50 rounded-full overflow-hidden">
              <div
                className="h-full bg-[var(--sc-emerald-dark)] rounded-full transition-all duration-500 ease-linear"
                style={{ width: `${(autoCloseIn / AUTO_CLOSE_SECONDS) * 100}%` }}
              />
            </div>
            <span className="text-[10px] font-mono font-bold text-[var(--sc-text-dim)] tabular-nums">{autoCloseIn}s</span>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={downloadBagReceipt}
              className="w-full py-3.5 bg-[var(--sc-emerald-dark)] hover:bg-[var(--sc-emerald)] text-white font-bold text-xs rounded-xl shadow-md flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">receipt_long</span>
              <span>DOWNLOAD / PRINT RECEIPT</span>
            </button>
            <button
              type="button"
              onClick={openWhatsAppBagReceipt}
              className="w-full py-3.5 bg-[#2C6B4F] hover:bg-[#1F4D3A] text-white font-bold text-xs rounded-xl shadow-md flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/>
              </svg>
              <span>SEND ORDER RECEIPT ON WHATSAPP</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setConfirmedReceipt(null);
                setEmailStatus(null);
                onClose();
                if (onViewOrders) onViewOrders();
              }}
              className="w-full py-3 bg-[#171310] hover:bg-[var(--sc-emerald)] text-[#f3ebd9] font-bold text-xs rounded-xl transition-all cursor-pointer"
            >
              VIEW IN MY BOOKINGS & ORDERS
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-[var(--sc-bg-soft)] rounded-3xl p-5 md:p-8 max-w-2xl w-full border border-[var(--sc-border)]/60 shadow-2xl space-y-6 my-6 relative max-h-[92vh] overflow-y-auto">
          {/* Header */}
          <div className="flex justify-between items-start border-b border-[var(--sc-border)]/40 pb-4">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--sc-emerald-dark)] bg-[var(--sc-emerald)]/10 px-3 py-1 rounded-full">
                Express Jewellery Bag Checkout
              </span>
              <h2 className="font-serif text-xl md:text-2xl font-bold text-[var(--sc-text)] mt-1.5">
                Purchase {cartItems.length} {cartItems.length === 1 ? 'Item' : 'Items'}
              </h2>
            </div>
            <button
              onClick={onClose}
              className="p-2 bg-[var(--sc-accent-warm)] hover:bg-[var(--sc-border)] rounded-full text-[var(--sc-text)] transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-lg">close</span>
            </button>
          </div>

          {/* Cart Items List Summary */}
          <div className="bg-[var(--sc-surface)] p-4 rounded-2xl border border-[var(--sc-border)]/40 space-y-3">
            <h4 className="text-xs font-bold text-[var(--sc-text-dim)] uppercase tracking-wider">
              Bag Items Summary
            </h4>
            <div className="space-y-2 max-h-40 overflow-y-auto divide-y divide-[var(--sc-border)]">
              {cartItems.map((item) => (
                <div key={item.productId} className="flex items-center justify-between pt-2 first:pt-0 text-xs">
                  <div className="flex items-center gap-3">
                    <ProductImage
                      src={item.product.images[0]}
                      alt={item.product.name}
                      className="w-10 h-10 object-cover rounded-lg border border-[var(--sc-border)]/30"
                    />
                    <div>
                      <p className="font-bold text-[var(--sc-text)]">{item.product.name}</p>
                      <p className="text-[11px] text-[var(--sc-text-dim)]">
                        {item.product.type === 'Rental'
                          ? `Rental ${item.product.rentalPriceDay || ''}`
                          : `Qty: ${item.quantity}`}
                        {item.product.type === 'Rental' && ` • Qty: ${item.quantity}`}
                      </p>
                    </div>
                  </div>
                  <span className="font-bold text-[var(--sc-emerald-dark)]">
                    {item.product.type === 'Rental' ? item.product.rentalPriceDay || item.product.price : item.product.price}
                  </span>
                </div>
              ))}
            </div>

            {hasRentalItems && (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[var(--sc-text-dim)]">Rental period <span className="text-red-500">*</span> (applies to rental items)</label>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-[var(--sc-text-dim)] mb-1 uppercase tracking-wider">From</label>
                    <DateInputDDMMYY id="bag-rental-from-date" value={rentalFromDate} onChange={setRentalFromDate} min={new Date().toISOString().split('T')[0]} placeholder="DD/MM/YY" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[var(--sc-text-dim)] mb-1 uppercase tracking-wider">To</label>
                    <DateInputDDMMYY id="bag-rental-to-date" value={rentalToDate} onChange={setRentalToDate} min={rentalFromDate || new Date().toISOString().split('T')[0]} placeholder="DD/MM/YY" />
                  </div>
                </div>
                <p className="text-[11px] font-bold text-[var(--sc-emerald-dark)] mt-1.5 flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-sm">date_range</span>
                  {rentalRangeDays >= 1
                    ? `${rentalRangeDays} ${rentalRangeDays === 1 ? 'day' : 'days'} (${formatDateDDMMYY(rentalFromDate)} → ${formatDateDDMMYY(rentalToDate)})`
                    : 'Select a valid From → To range'}
                </p>
              </div>
            )}
            <div className="border-t border-[var(--sc-border)] pt-2 flex items-center justify-between text-xs font-bold">
              <span>{hasRentalItems ? 'Sale + Rental Subtotal:' : 'Items Subtotal:'}</span>
              <span className="text-[var(--sc-text)]">₹{subtotal.toLocaleString('en-IN')}</span>
            </div>
            {hasRentalItems && (
              <>
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>Security Deposit (refundable):</span>
                  <span className="text-[var(--sc-emerald-dark)]">{formatINR(securityDepositNum)}</span>
                </div>
                <p className="text-[10px] text-[var(--sc-text-dim)]">{SECURITY_DEPOSIT_NOTE}</p>
              </>
            )}
            <div className="border-t border-[var(--sc-border)] pt-2 flex items-center justify-between text-xs font-bold">
              <span>Shipping Charges:</span>
              <span className="text-[var(--sc-emerald-dark)]">
                {shippingFeeNum === 0 ? 'FREE' : `₹${shippingFeeNum}`}
              </span>
            </div>
            <div className="border-t border-[var(--sc-border)] pt-2 flex items-center justify-between text-sm font-bold text-[var(--sc-text)]">
              <span>Grand Total:</span>
              <span className="text-[var(--sc-emerald-dark)] text-lg">₹{grandTotal.toLocaleString('en-IN')}</span>
            </div>
            <p className="text-[10px] text-[var(--sc-text-dim)] mt-1">{shippingNote}</p>
          </div>

          {/* Form Section: Delivery Address & Customer Details */}
          <div className="space-y-4">
            <h3 className="font-serif font-bold text-[var(--sc-text)] text-sm md:text-base flex items-center gap-2">
              <span className="material-symbols-outlined text-[var(--sc-emerald-dark)] text-lg">local_shipping</span>
              <span>1. Delivery Address & Customer Details</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — this field must be filled in before you can proceed">
                  Customer Full Name <span className="text-red-500" title="Required">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Suji Shyamala"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald)]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — order confirmation & receipt will be emailed here">
                  Contact / WhatsApp Number <span className="text-red-500" title="Required">*</span>
                </label>
                <input
                  type="tel"
                  placeholder="e.g. 9363710342"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald)]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — order confirmation & receipt will be emailed here">
                Email <span className="text-red-500" title="Required">*</span>
              </label>
              <input
                type="email"
                placeholder="e.g. suji@example.com"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald)]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — this field must be filled in before you can proceed">
                Complete Delivery Address <span className="text-red-500" title="Required">*</span>
              </label>
              <textarea
                rows={2}
                placeholder="Enter Door No, Street, Area, City"
                value={customerAddress}
                onChange={(e) => setCustomerAddress(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald)] resize-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — used to calculate delivery charges">
                  State / Province <span className="text-red-500" title="Required">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Tamil Nadu"
                  value={deliveryState}
                  onChange={(e) => setDeliveryState(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald)]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — used to calculate delivery charges">
                  Pincode <span className="text-red-500" title="Required">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. 600017"
                  value={deliveryPincode}
                  onChange={(e) => setDeliveryPincode(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald)]"
                />
              </div>
            </div>
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-4 pt-2 border-t border-[var(--sc-border)]/40">
            <div className="flex items-center justify-between">
              <h3 className="font-serif font-bold text-[var(--sc-text)] text-sm md:text-base flex items-center gap-2">
                <span className="material-symbols-outlined text-[var(--sc-emerald-dark)] text-lg">payments</span>
                <span>2. Payment</span>
              </h3>
            </div>

            <div className="bg-[var(--sc-surface)] p-5 rounded-2xl border border-[var(--sc-border)]/40 space-y-4">
                <div className="flex items-center justify-between border-b border-[var(--sc-border)] pb-3">
                  <div>
                    <h4 className="font-bold text-xs text-[var(--sc-text)]">Razorpay Official Secure Checkout</h4>
                    <p className="text-[11px] text-[var(--sc-text-dim)]">UPI (GPay/PhonePe), Credit & Debit Cards, NetBanking, Wallets</p>
                  </div>
                  <span className="bg-emerald-50 text-emerald-800 font-bold text-[10px] px-2.5 py-1 rounded-full border border-emerald-200 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse"></span>
                    <span>100% Secure</span>
                  </span>
                </div>

                <div className="bg-[var(--sc-bg-soft)] p-3.5 rounded-xl border border-[var(--sc-border)]/30 flex items-center justify-between text-xs">
                  <div>
                    <div className="flex justify-between">
                      <span className="text-[var(--sc-text-dim)] block">{hasRentalItems ? 'Sale + Rental Subtotal:' : 'Items Subtotal:'}</span>
                      <span className="font-bold text-[var(--sc-text)]">₹{subtotal.toLocaleString('en-IN')}</span>
                    </div>
                    {hasRentalItems && (
                      <div className="flex justify-between">
                        <span className="text-[var(--sc-text-dim)]">Security Deposit (refundable):</span>
                        <span className="font-bold text-[var(--sc-text)]">{formatINR(securityDepositNum)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-[var(--sc-text-dim)]">Shipping Charges:</span>
                      <span className="font-bold text-[var(--sc-emerald-dark)]">
                        {shippingFeeNum === 0 ? 'FREE' : `₹${shippingFeeNum}`}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[var(--sc-border)] pt-1 mt-1">
                      <span className="text-[var(--sc-text-dim)] text-[11px]">Grand Total:</span>
                      <strong className="text-base text-[var(--sc-emerald-dark)]">₹{grandTotal.toLocaleString('en-IN')}</strong>
                    </div>
                  </div>
                </div>
              </div>
          </div>

          {/* Form Error Banner */}
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
              <span className="material-symbols-outlined text-sm text-red-600">error</span>
              <span>{formError}</span>
            </div>
          )}

          {/* Action Button */}
          <div className="pt-2">
            <button
              type="button"
              onClick={handleRazorpayCheckout}
              disabled={isSubmitting}
              className="w-full py-4 bg-[var(--sc-emerald)] hover:bg-[var(--sc-emerald-light)] text-white font-bold text-sm rounded-2xl transition-all shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer active:scale-99"
            >
              <span className="material-symbols-outlined text-lg">lock</span>
              <span>
                {isSubmitting
                  ? 'LAUNCHING RAZORPAY GATEWAY...'
                  : `PAY ₹${grandTotal.toLocaleString('en-IN')} VIA RAZORPAY`}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
