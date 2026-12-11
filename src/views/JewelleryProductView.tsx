import React, { useState, useEffect } from 'react';
import Swal from 'sweetalert2';
import { ViewMode, Product, HennaBooking, CustomerAccount, PendingAuthAction } from '../types';
import { STUDIO_INFO } from '../data/mockData';
import {
  insertSupabaseJewelleryCustomer,
  insertSupabaseJewelleryBooking,
  decrementProductStockInDb,
} from '../lib/supabaseService';
import { initiateRazorpayPayment } from '../lib/razorpay';
import { sendBookingConfirmationEmails, EmailSendResult } from '../lib/emailService';
import { openPrintableReceipt } from '../lib/receipt';
import {
  calcRental,
  formatINR,
  rentalDaysBetween,
  SECURITY_DEPOSIT_NOTE,
  SECURITY_DEPOSIT_RATE,
} from '../lib/rentalCalc';
import DateInputDDMMYY from '../components/DateInputDDMMYY';
import { ProductImage } from '../components/ProductImage';
import { JewelleryLoadMore } from '../components/JewelleryLoadMore';
import { JewelleryCardSkeleton } from '../components/JewelleryCardSkeleton';
import { formatDateDDMMYY } from '../lib/dateFormat';
import { resolveJewelleryCode } from '../lib/productCode';

interface JewelleryProductViewProps {
  product: Product;
  products?: Product[];
  hasMoreJewellery?: boolean;
  isLoadingJewellery?: boolean;
  isLoadingMoreJewellery?: boolean;
  jewelleryPageError?: string | null;
  onLoadMoreJewellery?: () => void;
  onSelectProduct?: (product: Product) => void;
  onNavigate: (view: ViewMode) => void;
  onAddOrder?: (order: HennaBooking) => Promise<{ success: boolean; isConfigured: boolean; error?: string }>;
  isAuthenticated?: boolean;
  customerUser?: CustomerAccount | null;
  onRequireAuth?: (pendingAction?: PendingAuthAction) => void;
  onAddToCart?: (product: Product, quantity?: number) => void;
  onToggleWishlist?: (product: Product) => void;
  wishlistIds?: string[];
  onDecrementStock?: (productId: string, quantity: number) => Promise<void>;
  onOpenCart?: () => void;
  onOpenWishlist?: () => void;
  onRefreshJewellery?: () => void;
}

export const JewelleryProductView: React.FC<JewelleryProductViewProps> = ({
  product,
  products = [],
  hasMoreJewellery = false,
  isLoadingJewellery = false,
  isLoadingMoreJewellery = false,
  jewelleryPageError = null,
  onLoadMoreJewellery,
  onSelectProduct,
  onNavigate,
  onAddOrder,
   isAuthenticated = false,
   customerUser = null,
   onRequireAuth,
   onAddToCart,
  onToggleWishlist,
  wishlistIds = [],
  onDecrementStock,
  onOpenCart,
  onOpenWishlist,
  onRefreshJewellery,
}) => {
  const [activeTab, setActiveTab] = useState<'all' | 'bridal' | 'minimal' | 'hair' | 'rent'>('all');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [detailImageIndex, setDetailImageIndex] = useState<number>(0);
  const [checkoutProduct, setCheckoutProduct] = useState<Product | null>(null);
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [customerEmail, setCustomerEmail] = useState<string>('');
  const [emailStatus, setEmailStatus] = useState<EmailSendResult | null>(null);
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [deliveryState, setDeliveryState] = useState<string>('Tamil Nadu');
  const [deliveryPincode, setDeliveryPincode] = useState<string>('');
  const [rentalFromDate, setRentalFromDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [rentalToDate, setRentalToDate] = useState<string>(() => new Date(Date.now() + 2 * 86400000).toISOString().split('T')[0]);
  // Inclusive rental length in days, derived from the from/to dates.
  const rentalRangeDays = rentalDaysBetween(rentalFromDate, rentalToDate);
  const rentalDays = Math.max(1, rentalRangeDays || 1);
  const [confirmedOrderCard, setConfirmedOrderCard] = useState<{
    ref: string; productName: string; clientName: string; phone: string; clientEmail: string;
    deliveryAddress: string; deliveryState: string; deliveryPincode: string;
    itemPrice: string; shippingFee: string; totalAmount: string; transactionId: string; image: string;
    isRental?: boolean; rentalBreakdown?: string; securityDeposit?: string; rentalPeriod?: string;
  } | null>(null);

  useEffect(() => {
    if (customerUser) {
      if (!customerName) setCustomerName(customerUser.name || '');
      if (!customerPhone) setCustomerPhone(customerUser.phone || '');
      if (!customerEmail && customerUser.email) setCustomerEmail(customerUser.email);
    }
  }, [customerUser]);

  const AUTO_CLOSE_SECONDS = 10;
  const [autoCloseIn, setAutoCloseIn] = useState<number>(AUTO_CLOSE_SECONDS);

  // Auto-close the Order Success card a few seconds after payment.
  useEffect(() => {
    if (!confirmedOrderCard) {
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
      setConfirmedOrderCard(null);
      setEmailStatus(null);
    }, AUTO_CLOSE_SECONDS * 1000);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [confirmedOrderCard]);

  useEffect(() => {
    if (product && product.id) {
      setSelectedDetailProduct(product);
      setDetailImageIndex(0);
    }
  }, [product?.id]);

  const displayProducts = [...products];
  if (!displayProducts.some(p => p?.id === product?.id) && product) {
    displayProducts.push(product);
  }
  const filteredProducts = displayProducts.filter((p) => p != null && (
    activeTab === 'all' ? true
    : activeTab === 'bridal' ? (p.category === 'Bridal' || p.category === 'Royal')
    : activeTab === 'minimal' ? p.category === 'Minimal'
    : activeTab === 'hair' ? p.category === 'Hair'
    : activeTab === 'rent' ? p.type === 'Rental'
    : true
  ));

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };
  const getProductQty = (id: string) => quantities[id] || 1;
  const setProductQty = (id: string, qty: number, max: number) => {
    setQuantities((prev) => ({ ...prev, [id]: Math.max(1, Math.min(qty, max || 1)) }));
  };
  const getMRP = (priceStr: string) => {
    const num = parseInt(priceStr.replace(/[^0-9]/g, ''), 10);
    if (isNaN(num)) return '₹29,999';
    return `₹${Math.round(num * 1.18).toLocaleString('en-IN')}`;
  };

  const handleWishlistClick = (e: React.MouseEvent, prod: Product) => {
    e.stopPropagation();
    if (onToggleWishlist) {
      onToggleWishlist(prod);
      showToast(!wishlistIds.includes(prod.id) ? `❤️ Added ${prod.name} to wishlist` : 'Removed from wishlist');
    }
  };

  const handleAddToCartClick = (e: React.MouseEvent, prod: Product) => {
    e.stopPropagation();
    if ((prod.stock ?? 1) <= 0) { showToast(`⚠️ ${prod.name} is out of stock.`); return; }
    const qty = getProductQty(prod.id);
    if (onAddToCart) {
      onAddToCart(prod, qty);
      if (isAuthenticated) showToast(`🛍️ Added ${qty}x ${prod.name} to bag!`);
    }
  };

  // Buy for Sale items, Rent for Rental items — the button label, icon and
  // auth prompt all follow the product type.
  const handleBuyNowAndProceed = (prod: Product, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if ((prod.stock ?? 1) <= 0) { showToast(`⚠️ ${prod.name} is out of stock.`); return; }
    if (!isAuthenticated) {
      if (onRequireAuth) {
        onRequireAuth({ action: 'buy', targetView: 'product' });
      }
      Swal.fire({
        icon: 'warning',
        title: 'Authentication Required',
        text: prod.type === 'Rental'
          ? 'Please sign in or register an account before renting this jewellery.'
          : 'Please sign in or register an account before placing your order.',
        confirmButtonColor: 'var(--sc-emerald-dark)',
      });
      return;
    }
    setCheckoutProduct(prod);
    if (customerUser) { setCustomerName(customerUser.name || ''); setCustomerPhone(customerUser.phone || ''); if (customerUser.email) setCustomerEmail(customerUser.email); }
  };

  const TAMIL_NADU_PIN_PREFIXES = ['60', '61', '62', '63', '64'];

  function calcShippingFeeForProduct(state: string, pincode: string): number {
    const digits = (pincode || '').replace(/[^0-9]/g, '');
    const isTNPIN = digits.length >= 2 && TAMIL_NADU_PIN_PREFIXES.includes(digits.slice(0, 2));
    if (isTNPIN) return 60;
    return 150;
  }

  const handleRazorpayJewelleryOrder = async () => {
    if (!checkoutProduct) return;
    if (!customerName.trim()) {
      Swal.fire({ icon: 'error', title: 'Validation Error', text: 'Please enter your full name.', confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }
    if (!customerPhone.trim() || customerPhone.trim().length < 10) {
      Swal.fire({ icon: 'error', title: 'Validation Error', text: 'Please enter a valid 10-digit mobile number.', confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }
    if (!customerEmail.trim() || !customerEmail.trim().includes('@')) {
      Swal.fire({ icon: 'error', title: 'Validation Error', text: 'Please enter a valid email address — the booking confirmation & receipt will be sent to this email.', confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }
    const isRentalCheck = checkoutProduct.type === 'Rental';
    if (isRentalCheck) {
      if (!rentalFromDate || !rentalToDate) {
        Swal.fire({ icon: 'error', title: 'Rental Dates Required', text: 'Please select both the rental From and To dates.', confirmButtonColor: 'var(--sc-emerald-dark)' });
        return;
      }
      if (rentalRangeDays < 1) {
        Swal.fire({ icon: 'error', title: 'Invalid Rental Dates', text: 'The rental To date cannot be before the From date.', confirmButtonColor: 'var(--sc-emerald-dark)' });
        return;
      }
    }
    if (!customerAddress.trim() || customerAddress.trim().length < 8) {
      Swal.fire({ icon: 'error', title: 'Validation Error', text: 'Please enter complete delivery address.', confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }
    if (!deliveryState.trim()) {
      Swal.fire({ icon: 'error', title: 'Validation Error', text: 'Please enter the delivery State.', confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }
    if (!deliveryPincode.trim()) {
      Swal.fire({ icon: 'error', title: 'Validation Error', text: 'Please enter the delivery Pincode.', confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }
    if (!/^\d{6}$/.test(deliveryPincode.trim())) {
      Swal.fire({ icon: 'error', title: 'Validation Error', text: 'Please enter a valid 6-digit Pincode.', confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }

    const qty = getProductQty(checkoutProduct.id) || 1;
    const isRental = checkoutProduct.type === 'Rental';
    const shippingFeeNum = calcShippingFeeForProduct(deliveryState, deliveryPincode);

    // Rental: charge per-day rent for the chosen days + 40% of the original
    // jewellery price as a refundable security deposit.
    // e.g. original ₹2,000, rent ₹600/day × 3 days
    //   → rental ₹1,800 + deposit ₹600 = ₹2,400 (+ shipping)
    // Sale: charge the full original price as before, no deposit.
    const rental = isRental
      ? calcRental({
          originalPrice: checkoutProduct.price,
          rentalPricePerDay: checkoutProduct.rentalPriceDay || '₹0/day',
          days: rentalDays,
          qty,
        })
      : null;
    // Guard: a rental with no per-day price (or no original price to base
    // the deposit on) must never check out at ₹0 rent.
    if (isRental && (!rental || rental.rentalPerDayPerPiece <= 0 || rental.originalPricePerPiece <= 0)) {
      Swal.fire({ icon: 'error', title: 'Rental Price Not Set', text: `Rental price is not set for ${checkoutProduct.name}. Please WhatsApp the studio to book this rental.`, confirmButtonColor: 'var(--sc-emerald-dark)' });
      return;
    }
    const subtotal = rental ? rental.rentalTotal : (parseInt(checkoutProduct.price.replace(/[^0-9]/g, ''), 10) || 2500) * qty;
    const securityDepositNum = rental ? rental.securityDeposit : 0;
    const totalAmountNum = subtotal + securityDepositNum + shippingFeeNum;
    const formattedItemPrice = rental
      ? `${formatINR(rental.rentalTotal)} rental (${formatINR(rental.rentalPerDayPerPiece)}/day × ${rental.days} days, ${qty} Qty)`
      : `₹${subtotal.toLocaleString('en-IN')} (${qty} Qty)`;
    const formattedShipping = shippingFeeNum === 0 ? 'FREE' : `₹${shippingFeeNum}`;
    const formattedTotal = `₹${totalAmountNum.toLocaleString('en-IN')}`;
    const formattedDeposit = formatINR(securityDepositNum);
    // Customer-facing breakdown — never shows the original amount (it is
    // only used internally to calculate the 40% deposit).
    const rentalBreakdown = rental
      ? `Rental ${formatDateDDMMYY(rentalFromDate)} → ${formatDateDDMMYY(rentalToDate)} (${formatINR(rental.rentalPerDayPerPiece)}/day × ${rental.days} days = ${formatINR(rental.rentalTotal)}) | Security deposit ${formattedDeposit} (refundable after safe return)`
      : '';
    // Internal studio record (DB notes only, not shown to the customer).
    const rentalBreakdownInternal = rental
      ? `Original price ${formatINR(rental.originalPricePerPiece)} × ${qty} = ${formatINR(rental.originalTotal)} | ${rentalBreakdown}`
      : '';
    const startDateIso = rental ? rentalFromDate : new Date().toISOString().split('T')[0];
    const endDateIso = rental ? rentalToDate : startDateIso;
    const refCode = `JW-${Math.floor(100000 + Math.random() * 900000)}`;

    try {
      const paymentResult = await initiateRazorpayPayment({
        bookingRef: refCode,
        orderType: checkoutProduct.type === 'Rental' ? 'jewellery_rental' : 'jewellery_single',
        amount: totalAmountNum,
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        customerPhone: customerPhone.trim(),
        serviceOrProductName: isRental
          ? `${checkoutProduct.name} (${qty} Qty) — Rental ${rentalDays} days: ${formatINR(rental!.rentalTotal)} + Deposit ${formattedDeposit}`
          : `${checkoutProduct.name} (${qty} Qty)`,
        notes: `${rentalBreakdown ? rentalBreakdown + ' | ' : ''}Courier Address: ${customerAddress.trim()}, State: ${deliveryState.trim()}, Pincode: ${deliveryPincode.trim()}`,
        jewelleryId: checkoutProduct.id,
        deliveryAddress: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`,
        itemsToDecrement: [{ productId: checkoutProduct.id, quantity: qty }],
        shippingFee: formattedShipping,
        startDate: rental ? startDateIso : undefined,
        endDate: rental ? endDateIso : undefined,
        durationDays: rental ? rental.days : undefined,
      });

      if (!paymentResult.success) {
        Swal.fire({ icon: 'error', title: 'Payment Failed', text: paymentResult.error || 'Payment failed. Please retry.', confirmButtonColor: 'var(--sc-emerald-dark)' });
        return;
      }
      const verifiedTxnId = paymentResult.razorpay_payment_id || `RZP-PAY-${Date.now()}`;

      const newOrder: HennaBooking = {
        id: `jewel-order-${Date.now()}`, ref: refCode,
        serviceCategory: 'Jewellery Rental & Sale',
        serviceName: `${checkoutProduct.name} (${qty} Qty)`,
        date: new Date().toISOString().split('T')[0], timeSlot: 'Express Shipping',
        location: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`, clientName: customerName.trim(),
        clientEmail: customerEmail.trim(),
        phone: customerPhone.trim(), wa: customerPhone.trim(),
        deliveryAddress: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`,
        shippingFee: formattedShipping,
        specialRequests: `${rentalBreakdown ? rentalBreakdown + ' | ' : ''}${SECURITY_DEPOSIT_NOTE} Item: ${checkoutProduct.name} | Qty: ${qty} | Address: ${customerAddress.trim()} | State: ${deliveryState.trim()} | Pincode: ${deliveryPincode.trim()}`,
        status: 'Confirmed', type: 'jewellery', paymentStatus: 'Paid',
        paymentAmount: formattedTotal, totalPrice: formattedTotal, paymentMethod: 'Razorpay (Online Payment)',
        transactionId: verifiedTxnId,
      };

      await insertSupabaseJewelleryCustomer({ orderRef: refCode, customerName: customerName.trim(), phone: customerPhone.trim(), whatsapp: customerPhone.trim(), email: customerEmail.trim(), deliveryAddress: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`, productName: `${checkoutProduct.name} (${qty} Qty)`, jewelleryId: checkoutProduct.id, itemPrice: formattedItemPrice, shippingFee: formattedShipping, totalAmount: formattedTotal, paymentMethod: 'Razorpay (Online Payment)', upiTransactionId: verifiedTxnId, paymentStatus: 'Paid', orderStatus: 'Processing', notes: `${rentalBreakdownInternal ? rentalBreakdownInternal + ' | ' : ''}${SECURITY_DEPOSIT_NOTE} Express Jewellery Checkout. Address: ${customerAddress.trim()} | State: ${deliveryState.trim()} | Pincode: ${deliveryPincode.trim()}` });
      await insertSupabaseJewelleryBooking({ bookingRef: refCode, clientName: customerName.trim(), phone: customerPhone.trim(), email: customerEmail.trim(), productName: checkoutProduct.name, jewelleryId: checkoutProduct.id, bookingType: isRental ? 'Rental' : 'Purchase', startDate: startDateIso, endDate: endDateIso, durationDays: rental ? rental.days : 1, dailyRate: rental ? `${formatINR(rental.rentalPerDayPerPiece)}/day` : undefined, depositAmount: rental ? formattedDeposit : '₹0', totalPrice: formattedTotal, location: `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`, paymentStatus: 'Paid', paymentMethod: 'Razorpay (Online Payment)', transactionId: verifiedTxnId, status: 'Confirmed', notes: `${rentalBreakdownInternal ? rentalBreakdownInternal + ' | ' : ''}${SECURITY_DEPOSIT_NOTE} Express Courier. Qty: ${qty}. Address: ${customerAddress.trim()}` });
      await decrementProductStockInDb(checkoutProduct.id, qty);
      if (onDecrementStock) await onDecrementStock(checkoutProduct.id, qty);
      if (onAddOrder) await onAddOrder(newOrder);

      const deliveryAddressFull = `${customerAddress.trim()}, ${deliveryState.trim()} - ${deliveryPincode.trim()}`;
      setConfirmedOrderCard({ ref: refCode, productName: `${checkoutProduct.name} (${qty} Qty)`, clientName: customerName.trim(), phone: customerPhone.trim(), clientEmail: customerEmail.trim(), deliveryAddress: customerAddress.trim(), deliveryState: deliveryState.trim(), deliveryPincode: deliveryPincode.trim(), itemPrice: formattedItemPrice, shippingFee: formattedShipping, totalAmount: formattedTotal, transactionId: verifiedTxnId, image: checkoutProduct.images[0], isRental, rentalBreakdown, securityDeposit: rental ? formattedDeposit : undefined, rentalPeriod: rental ? `${formatDateDDMMYY(startDateIso)} to ${formatDateDDMMYY(endDateIso)} (${rental.days} days)` : undefined });
      setCheckoutProduct(null);

      // Send the same booking confirmation email (EmailJS) as the Mehandi flow
      const emailRes = await sendBookingConfirmationEmails({
        ref: refCode,
        clientName: customerName.trim(),
        clientEmail: customerEmail.trim(),
        clientPhone: customerPhone.trim(),
        clientWa: customerPhone.trim(),
        serviceName: `${checkoutProduct.name} (${qty} Qty)`,
        serviceCategory: 'Jewellery Rental & Sale',
        date: startDateIso,
        timeSlot: isRental ? `Express Courier — Rental ${rentalDays} days` : 'Express Courier — Dispatch',
        location: deliveryAddressFull,
        specialRequests: `${rentalBreakdown ? rentalBreakdown + ' | ' : ''}${SECURITY_DEPOSIT_NOTE} Address: ${deliveryAddressFull}`,
        type: 'jewellery',
        paymentStatus: 'Paid',
        paymentAmount: formattedTotal,
        paymentMethod: 'Razorpay (Online Payment)',
        transactionId: verifiedTxnId,
        receipt: {
          title: isRental ? 'Jewellery Rental Receipt' : 'Jewellery Order Receipt',
          ref: refCode,
          date: formatDateDDMMYY(startDateIso),
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          address: deliveryAddressFull,
          items: [
            { label: `${isRental ? 'Jewellery Rental' : 'Jewellery'} — ${checkoutProduct.name} (${qty} Qty)`, value: formattedItemPrice },
            ...(isRental && rentalBreakdown ? [{ label: 'Rental Breakdown', value: rentalBreakdown }] : []),
          ],
          summary: [
            ...(isRental && rental ? [{ label: 'Security Deposit (refundable)', value: formattedDeposit }] : []),
            { label: 'Shipping', value: formattedShipping },
          ],
          totalLabel: 'Total Paid',
          totalAmount: formattedTotal,
          paymentMethod: 'Razorpay (Online Payment)',
          paymentStatus: 'Paid',
          transactionId: verifiedTxnId,
          notes: isRental ? `Rental Period: ${formatDateDDMMYY(startDateIso)} to ${formatDateDDMMYY(endDateIso)} (${rentalDays} days)` : undefined,
        },
      });
      setEmailStatus(emailRes);
    } catch (err: any) {
      console.error('Razorpay jewellery checkout error:', err);
      Swal.fire({
        icon: 'error',
        title: 'Payment Error',
        text: err?.message || 'Payment failed. Please retry.',
        confirmButtonColor: 'var(--sc-emerald-dark)',
      });
    }
  };

  const downloadOrderReceipt = () => {
    if (!confirmedOrderCard) return;
    const items = [
      { label: `${confirmedOrderCard.isRental ? 'Jewellery Rental' : 'Jewellery'} — ${confirmedOrderCard.productName}`, value: confirmedOrderCard.itemPrice },
    ];
    if (confirmedOrderCard.isRental && confirmedOrderCard.rentalBreakdown) {
      items.push({ label: 'Rental Breakdown', value: confirmedOrderCard.rentalBreakdown });
    }
    const summary = [
      ...(confirmedOrderCard.isRental && confirmedOrderCard.securityDeposit
        ? [{ label: 'Security Deposit (refundable)', value: confirmedOrderCard.securityDeposit }]
        : []),
      { label: 'Shipping', value: confirmedOrderCard.shippingFee },
    ];
    openPrintableReceipt({
      title: confirmedOrderCard.isRental ? 'Jewellery Rental Receipt' : 'Jewellery Order Receipt',
      ref: confirmedOrderCard.ref,
      date: formatDateDDMMYY(new Date().toISOString().split('T')[0]),
      customerName: confirmedOrderCard.clientName,
      customerPhone: confirmedOrderCard.phone,
      customerEmail: confirmedOrderCard.clientEmail,
      address: `${confirmedOrderCard.deliveryAddress}, ${confirmedOrderCard.deliveryState} - ${confirmedOrderCard.deliveryPincode}`,
      items,
      summary,
      totalLabel: 'Total Paid',
      totalAmount: confirmedOrderCard.totalAmount,
      paymentMethod: 'Razorpay (Online Payment)',
      paymentStatus: 'Paid',
      transactionId: confirmedOrderCard.transactionId,
      notes: confirmedOrderCard.isRental && confirmedOrderCard.rentalPeriod ? `Rental Period: ${confirmedOrderCard.rentalPeriod}` : undefined,
    });
  };

  const openWhatsAppOrderReceipt = () => {
    if (!confirmedOrderCard) return;
    const cleanPhone = STUDIO_INFO.whatsapp.replace(/[^0-9]/g, '');
    const rentalLines = confirmedOrderCard.isRental
      ? `\n🔁 *Rental:* ${confirmedOrderCard.rentalBreakdown}\n🛡️ *Security Deposit (refundable after safe return):* ${confirmedOrderCard.securityDeposit}\n📅 *Rental Period:* ${confirmedOrderCard.rentalPeriod}`
      : '';
    const message = `Hello Shyam Creations! I placed a Jewellery ${confirmedOrderCard.isRental ? 'Rental' : 'Order'}:\n🛍️ *Ref:* ${confirmedOrderCard.ref}\n👑 *Item:* ${confirmedOrderCard.productName}\n💰 *Item Price / Rental:* ${confirmedOrderCard.itemPrice}${rentalLines}\n🚚 *Shipping Charges:* ${confirmedOrderCard.shippingFee}\n💵 *Grand Total:* ${confirmedOrderCard.totalAmount}\n📲 *Txn ID:* ${confirmedOrderCard.transactionId}\n👤 *Name:* ${confirmedOrderCard.clientName}\n📞 *Phone:* ${confirmedOrderCard.phone}\n📍 *Address:* ${confirmedOrderCard.deliveryAddress}, ${confirmedOrderCard.deliveryState} - ${confirmedOrderCard.deliveryPincode}`;
    window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`, '_blank');
  };

  const [selectedDetailProduct, setSelectedDetailProduct] = useState<Product | null>(null);

  const detailImages = selectedDetailProduct?.images?.length ? selectedDetailProduct.images : [];
  const detailImageSrc = detailImages[detailImageIndex] || detailImages[0];
  const goToDetailImage = (index: number) => {
    if (detailImages.length === 0) return;
    setDetailImageIndex(Math.min(Math.max(index, 0), detailImages.length - 1));
  };

  return (
    <div className="pt-40 lg:pt-20 pb-16 px-4 md:px-12 max-w-7xl mx-auto space-y-8 min-h-screen">
      {toastMessage && (
        <div className="fixed top-28 lg:top-16 right-4 z-50 bg-[#171310] text-[#f3ebd9] border border-[var(--sc-emerald)] px-5 py-3 rounded-xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-top-4 duration-300">
          <span className="material-symbols-outlined text-[var(--sc-emerald)] text-lg">verified</span>
          <span className="text-xs font-bold">{toastMessage}</span>
        </div>
      )}

      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 border-b border-[var(--sc-border)]/40 pb-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold tracking-[0.25em] text-[var(--sc-emerald-dark)] uppercase">Jewellery Vault</span>
          </div>
          <h1 className="font-serif text-3xl md:text-4xl font-bold text-[var(--sc-text)] mt-1">Bridal Jewellery Collection</h1>
        </div>

        <div className="flex items-center gap-2">
          <button onClick={onOpenWishlist} className="px-3 py-2 bg-[var(--sc-surface)] hover:bg-[var(--sc-accent-warm)] text-[var(--sc-emerald-dark)] border border-[var(--sc-border)]/40 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <span className="material-symbols-outlined text-sm leading-none shrink-0 text-rose-500">favorite</span>
            <span>Wishlist ({wishlistIds.length})</span>
          </button>
          <button onClick={onOpenCart} className="px-4 py-2 bg-[var(--sc-emerald-dark)] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <span className="material-symbols-outlined text-sm leading-none shrink-0">shopping_bag</span>
            <span>Bag</span>
          </button>
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto bg-[var(--sc-accent-warm)]/60 p-1.5 rounded-2xl border border-[var(--sc-border)]/40 shrink-0">
        {[
          { id: 'all', label: 'All' },
          { id: 'bridal', label: 'Bridal' },
          { id: 'minimal', label: 'Minimal' },
          { id: 'hair', label: 'Hair' },
          { id: 'rent', label: 'Rent' },
        ].map((tab) => (
          <button key={tab.id} onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${activeTab === tab.id ? 'bg-[var(--sc-emerald-dark)] text-white shadow-xs' : 'text-[var(--sc-text-dim)] hover:text-[var(--sc-text)]'}`}>
            {tab.label}
          </button>
        ))}
      </div>

      {isLoadingJewellery ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6" aria-busy="true">
          {Array.from({ length: 8 }).map((_, i) => <JewelleryCardSkeleton key={i} />)}
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <span className="material-symbols-outlined text-6xl text-[var(--sc-text-dimmer)] mb-4">inventory_2</span>
          <h3 className="font-serif text-2xl font-bold text-[var(--sc-text)] mb-2">No Jewellery Items Available</h3>
          {/* <p className="text-[var(--sc-text-dim)] max-w-md">
            The jewellery collection is currently empty. Please add items to the <code className="bg-[var(--sc-surface)] px-2 py-1 rounded">jewellery</code> table in your Supabase database, then refresh this page.
          </p> */}
          {onRefreshJewellery && (
            <button
              onClick={onRefreshJewellery}
              className="mt-6 px-5 py-2.5 bg-[var(--sc-emerald-dark)] text-white rounded-xl font-bold text-sm flex items-center gap-2 cursor-pointer hover:bg-[var(--sc-accent-warm)] transition-all"
            >
              <span className="material-symbols-outlined text-sm">refresh</span>
              Refresh Collection
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {filteredProducts.map((prod) => {
            const isWishlisted = wishlistIds.includes(prod.id);
            const maxStock = prod.stock ?? 1;
            const inStock = maxStock > 0;
            const currentQty = getProductQty(prod.id);

            return (
              <div key={prod.id} onClick={() => setSelectedDetailProduct(prod)}
                className="bg-[var(--sc-bg-soft)] rounded-3xl overflow-hidden transition-all cursor-pointer group hover:shadow-lg relative border border-[var(--sc-border)]/30">
                <div className="relative aspect-[4/5] bg-[var(--sc-surface)] overflow-hidden flex items-center justify-center">
                  <ProductImage src={prod.images[0]} alt={prod.name}
                    className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-500" />
                  <button onClick={(e) => handleWishlistClick(e, prod)}
                    className="absolute top-3 right-3 p-2 rounded-full shadow-xs z-10 cursor-pointer transition-colors ${isWishlisted ? 'bg-rose-50 text-rose-600' : 'bg-white/80 hover:bg-white text-stone-400 hover:text-rose-500'}">
                    <span className="material-symbols-outlined text-lg">{isWishlisted ? 'favorite' : 'favorite_border'}</span>
                  </button>
                  <span className="absolute top-3 left-3 px-2.5 py-0.5 bg-stone-900/80 backdrop-blur-xs text-amber-300 text-[10px] font-bold uppercase rounded-full">{prod.category}</span>
                  <span className={`absolute bottom-3 left-3 px-2.5 py-0.5 text-[10px] font-bold rounded-full ${!inStock ? 'bg-red-900/80 text-white' : maxStock <= 2 ? 'bg-amber-800/80 text-amber-200' : 'bg-emerald-900/80 text-emerald-200'}`}>
                    {inStock ? `${maxStock} Available` : 'Out of Stock'}
                  </span>
                </div>

                <div className="p-4 space-y-3">
                  <h3 className="font-semibold text-base text-[var(--sc-text)] group-hover:text-[var(--sc-emerald-dark)] transition-colors leading-snug line-clamp-2">{prod.name}</h3>

                  {prod.type === 'Rental' ? (
                    <>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-black text-[var(--sc-text)]">{prod.rentalPriceDay || prod.price}<span className="text-xs font-bold text-[var(--sc-text-dim)]">/day</span></span>
                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md ml-auto">RENTAL</span>
                      </div>
                      <p className="text-[11px] text-[var(--sc-text-dim)]">
                        Security deposit {formatINR(Math.round((parseInt(prod.price.replace(/[^0-9]/g, ''), 10) || 0) * SECURITY_DEPOSIT_RATE))} (refundable)
                      </p>
                    </>
                  ) : (
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl font-black text-[var(--sc-text)]">{prod.price}</span>
                      <span className="text-sm text-[var(--sc-text-dimmer)] line-through">{getMRP(prod.price)}</span>
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md ml-auto">98% OFF</span>
                    </div>
                  )}

                  {inStock && (
                    <div className="flex items-center justify-between bg-[var(--sc-surface)] px-3 py-1.5 rounded-xl border border-[var(--sc-border)]/40 text-xs font-bold">
                      <span className="text-[var(--sc-text-dim)]">Qty:</span>
                      <div className="flex items-center gap-2">
                        <button onClick={() => setProductQty(prod.id, currentQty - 1, maxStock)} disabled={currentQty <= 1}
                          className="w-6 h-6 rounded bg-[var(--sc-accent-warm)] flex items-center justify-center font-bold disabled:opacity-30 cursor-pointer">-</button>
                        <span className="w-5 text-center">{currentQty}</span>
                        <button onClick={() => setProductQty(prod.id, currentQty + 1, maxStock)} disabled={currentQty >= maxStock}
                          className="w-6 h-6 rounded bg-[var(--sc-accent-warm)] flex items-center justify-center font-bold disabled:opacity-30 cursor-pointer">+</button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 pt-1">
                    <button onClick={(e) => handleAddToCartClick(e, prod)} disabled={!inStock}
                      className="py-3 px-3 bg-[var(--sc-accent-warm)] hover:bg-[var(--sc-emerald-dark)] text-[var(--sc-emerald-dark)] hover:text-white font-bold text-sm rounded-xl transition-all border border-[var(--sc-border)]/60 flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer">
                      <span className="material-symbols-outlined text-base leading-none shrink-0">add_shopping_cart</span>
                      <span>ADD TO CART</span>
                    </button>
                    <button onClick={(e) => handleBuyNowAndProceed(prod, e)} disabled={!inStock}
                      className="py-3 px-3 bg-[#171310] hover:bg-[var(--sc-emerald-dark)] text-[#f3ebd9] font-bold text-sm rounded-xl transition-all shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer">
                      <span className="material-symbols-outlined text-base leading-none shrink-0">{prod.type === 'Rental' ? 'autorenew' : 'shopping_bag'}</span>
                      <span>{!inStock ? 'OUT OF STOCK' : prod.type === 'Rental' ? 'RENT NOW' : 'BUY NOW'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination — fetch & show the next page of catalogue photos */}
      {filteredProducts.length > 0 && (
        <JewelleryLoadMore
          hasMore={hasMoreJewellery}
          isLoading={isLoadingMoreJewellery}
          error={jewelleryPageError}
          onLoadMore={onLoadMoreJewellery}
        />
      )}

      {/* Detail Modal */}
      {selectedDetailProduct && (() => {
        const maxStock = selectedDetailProduct.stock ?? 1;
        const inStock = maxStock > 0;
        const currentQty = getProductQty(selectedDetailProduct.id);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-200">
            <div className="bg-[var(--sc-surface)] rounded-3xl p-4 sm:p-8 max-w-lg w-full border border-[var(--sc-border)]/40 space-y-3 sm:space-y-5 relative max-h-[92dvh] overflow-y-auto">
              <div className="flex justify-between items-start border-b border-[var(--sc-border)]/30 pb-3">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--sc-emerald-dark)] bg-[var(--sc-emerald-dark)]/10 px-3 py-1 rounded-full">{selectedDetailProduct.category}</span>
                  <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--sc-text)] mt-2">{selectedDetailProduct.name}</h2>
                  <p className="text-[10px] font-mono text-[var(--sc-text-dim)] mt-1">Item ID: {resolveJewelleryCode(selectedDetailProduct)}</p>
                </div>
                <button onClick={() => setSelectedDetailProduct(null)} className="p-2 hover:bg-[var(--sc-accent-warm)] rounded-full cursor-pointer">
                  <span className="material-symbols-outlined text-lg">close</span>
                </button>
              </div>
              <div className="relative h-52 sm:h-auto sm:aspect-square bg-[var(--sc-bg-soft)] rounded-2xl p-4 border border-[var(--sc-border)] flex items-center justify-center overflow-hidden">
                <ProductImage src={detailImageSrc} alt={selectedDetailProduct.name} className="max-h-full object-contain" />
                {detailImages.length > 1 && (
                  <>
                    <button type="button" onClick={() => goToDetailImage(detailImageIndex - 1)} aria-label="Previous photo"
                      className="absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-all cursor-pointer">
                      <span className="material-symbols-outlined text-lg">chevron_left</span>
                    </button>
                    <button type="button" onClick={() => goToDetailImage(detailImageIndex + 1)} aria-label="Next photo"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-all cursor-pointer">
                      <span className="material-symbols-outlined text-lg">chevron_right</span>
                    </button>
                    <span className="absolute bottom-2 right-3 px-2 py-0.5 bg-black/60 text-white text-[10px] font-bold rounded-full">
                      {detailImageIndex + 1} / {detailImages.length}
                    </span>
                  </>
                )}
              </div>
              {selectedDetailProduct.type === 'Rental' ? (
                <div className="space-y-1">
                  <div className="flex items-baseline gap-3">
                    <span className="text-2xl font-black text-[var(--sc-text)]">{selectedDetailProduct.rentalPriceDay || selectedDetailProduct.price}<span className="text-xs font-bold text-[var(--sc-text-dim)]">/day</span></span>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">RENTAL</span>
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${inStock ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-red-700 bg-red-50 border-red-200'}`}>
                      {inStock ? `${maxStock} in stock` : 'Out of stock'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--sc-text-dim)]">
                    Security deposit {formatINR(Math.round((parseInt(selectedDetailProduct.price.replace(/[^0-9]/g, ''), 10) || 0) * SECURITY_DEPOSIT_RATE))} (refundable after safe return)
                  </p>
                </div>
              ) : (
                <div className="flex items-baseline gap-3">
                  <span className="text-2xl font-black text-[var(--sc-text)]">{selectedDetailProduct.price}</span>
                  <span className="text-sm text-[var(--sc-text-dimmer)] line-through">{getMRP(selectedDetailProduct.price)}</span>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${inStock ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-red-700 bg-red-50 border-red-200'}`}>
                    {inStock ? `${maxStock} in stock` : 'Out of stock'}
                  </span>
                </div>
              )}
              <div className="space-y-2.5 pt-2">
                <div className="grid grid-cols-2 gap-3">
                  <button onClick={(e) => { handleAddToCartClick(e, selectedDetailProduct); setSelectedDetailProduct(null); }} disabled={!inStock}
                    className="py-3 px-3 bg-[var(--sc-accent-warm)] hover:bg-[var(--sc-emerald-dark)] text-[var(--sc-emerald-dark)] hover:text-white font-bold text-sm rounded-xl transition-all border border-[var(--sc-border)]/60 flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer">
                    <span className="material-symbols-outlined text-base leading-none shrink-0">add_shopping_cart</span>
                    <span>ADD TO CART</span>
                  </button>
                  <button onClick={() => { const p = selectedDetailProduct; setSelectedDetailProduct(null); handleBuyNowAndProceed(p); }} disabled={!inStock}
                    className="py-3 px-3 bg-[#171310] hover:bg-[var(--sc-emerald-dark)] text-white font-bold text-sm rounded-xl transition-all shadow-md flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer">
                    <span className="material-symbols-outlined text-base leading-none shrink-0">{selectedDetailProduct.type === 'Rental' ? 'autorenew' : 'shopping_bag'}</span>
                    <span>{selectedDetailProduct.type === 'Rental' ? 'RENT NOW' : 'BUY NOW'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Checkout Modal */}
      {checkoutProduct && (() => {
        const qty = getProductQty(checkoutProduct.id) || 1;
        const isRental = checkoutProduct.type === 'Rental';
        const rental = isRental
          ? calcRental({ originalPrice: checkoutProduct.price, rentalPricePerDay: checkoutProduct.rentalPriceDay || '₹0/day', days: rentalDays, qty })
          : null;
        const subtotal = rental ? rental.rentalTotal : (parseInt(checkoutProduct.price.replace(/[^0-9]/g, ''), 10) || 2500) * qty;
        const securityDepositNum = rental ? rental.securityDeposit : 0;
        const shippingFeeNum = calcShippingFeeForProduct(deliveryState, deliveryPincode);
        const totalPayableNum = subtotal + securityDepositNum + shippingFeeNum;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 md:p-6 animate-in fade-in duration-200 overflow-y-auto">
            <div className="bg-[var(--sc-bg-soft)] rounded-3xl p-5 md:p-8 max-w-2xl w-full border border-[var(--sc-border)]/60 shadow-2xl space-y-5 my-6 relative max-h-[92dvh] overflow-y-auto">
              <div className="flex justify-between items-start border-b border-[var(--sc-border)]/40 pb-3">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--sc-emerald-dark)] bg-[var(--sc-emerald-dark)]/10 px-3 py-1 rounded-full">{isRental ? 'Jewellery Rental' : 'Direct Purchase'}</span>
                  <h2 className="font-serif text-xl md:text-2xl font-bold text-[var(--sc-text)] mt-1.5">{isRental ? 'Express Rental Checkout' : 'Express Checkout'} ({qty} {qty === 1 ? 'Item' : 'Items'})</h2>
                </div>
                <button onClick={() => setCheckoutProduct(null)} className="p-2 hover:bg-[var(--sc-accent-warm)] rounded-full cursor-pointer">
                  <span className="material-symbols-outlined text-lg">close</span>
                </button>
              </div>
              <div className="bg-[var(--sc-surface)] p-4 rounded-2xl border border-[var(--sc-border)]/40 flex flex-col sm:flex-row gap-4 items-center">
                <ProductImage src={checkoutProduct.images[0]} alt={checkoutProduct.name} className="w-24 h-24 object-cover rounded-xl border border-[var(--sc-border)]/30 shrink-0" />
                <div className="flex-1 space-y-1.5 text-center sm:text-left">
                  <h3 className="font-serif font-bold text-[var(--sc-text)]">{checkoutProduct.name}</h3>
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-4 gap-y-1 text-xs text-[var(--sc-text-dim)]">
                    <span>Qty: <strong>{qty}</strong></span>
                    <span>{isRental ? 'Rental' : 'Subtotal'}: <strong>₹{subtotal.toLocaleString('en-IN')}</strong></span>
                    {isRental && <span>Deposit: <strong>{formatINR(securityDepositNum)}</strong></span>}
                    <span>Shipping: <strong>{shippingFeeNum === 0 ? 'FREE' : `₹${shippingFeeNum}`}</strong></span>
                  </div>
                  <div className="pt-1 flex items-center justify-between border-t border-[var(--sc-border)]">
                    <span className="text-xs font-bold text-[var(--sc-text-dim)]">Total Payable:</span>
                    <span className="text-lg font-black text-[var(--sc-emerald-dark)]">₹{totalPayableNum.toLocaleString('en-IN')}</span>
                  </div>
                </div>
              </div>
              {isRental && rental && (
                <div className="space-y-3 bg-[var(--sc-surface)] p-4 rounded-2xl border border-[var(--sc-border)]/40">
                  <h3 className="font-serif font-bold text-[var(--sc-text)] text-sm flex items-center gap-2">
                    <span className="material-symbols-outlined text-[var(--sc-emerald-dark)]">autorenew</span>
                    Rental Period & Security Deposit
                  </h3>
                  <div>
                    <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-2">Rental period <span className="text-red-500">*</span></label>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-[var(--sc-text-dim)] mb-1 uppercase tracking-wider">From</label>
                        <DateInputDDMMYY id="rental-from-date" value={rentalFromDate} onChange={setRentalFromDate} min={new Date().toISOString().split('T')[0]} placeholder="DD/MM/YY" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-[var(--sc-text-dim)] mb-1 uppercase tracking-wider">To</label>
                        <DateInputDDMMYY id="rental-to-date" value={rentalToDate} onChange={setRentalToDate} min={rentalFromDate || new Date().toISOString().split('T')[0]} placeholder="DD/MM/YY" />
                      </div>
                    </div>
                    <p className="text-[11px] font-bold text-[var(--sc-emerald-dark)] mt-2 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-sm">date_range</span>
                      {rentalRangeDays >= 1
                        ? `${rentalRangeDays} ${rentalRangeDays === 1 ? 'day' : 'days'} (${formatDateDDMMYY(rentalFromDate)} → ${formatDateDDMMYY(rentalToDate)})`
                        : 'Select a valid From → To range'}
                    </p>
                  </div>
                  <div className="space-y-1.5 text-xs text-[var(--sc-text-dim)] border-t border-[var(--sc-border)] pt-3">
                    <div className="flex justify-between"><span>Rental ({formatINR(rental.rentalPerDayPerPiece)}/day × {rental.days} days)</span><span className="font-bold text-[var(--sc-text)]">{formatINR(rental.rentalTotal)}</span></div>
                    <div className="flex justify-between"><span>Security deposit (refundable)</span><span className="font-bold text-[var(--sc-emerald-dark)]">{formatINR(rental.securityDeposit)}</span></div>
                    <div className="flex justify-between border-t border-[var(--sc-border)] pt-1.5 font-bold text-sm text-[var(--sc-text)]"><span>Rental + Deposit</span><span className="text-[var(--sc-emerald-dark)]">{formatINR(rental.rentalPlusDeposit)}</span></div>
                    <p className="text-[11px] text-[var(--sc-text-dim)] pt-1">{SECURITY_DEPOSIT_NOTE}</p>
                  </div>
                </div>
              )}
              <div className="space-y-4">
                <h3 className="font-serif font-bold text-[var(--sc-text)] text-sm flex items-center gap-2">
                  <span className="material-symbols-outlined text-[var(--sc-emerald-dark)]">local_shipping</span>
                  Delivery Details
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — this field must be filled in before you can proceed">Full Name <span className="text-red-500">*</span></label>
                    <input type="text" placeholder="e.g. Suji Shyamala" value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald-dark)]" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — booking confirmation & receipt will be emailed here">Phone <span className="text-red-500">*</span></label>
                    <input type="tel" placeholder="e.g. 9363710342" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald-dark)]" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — booking confirmation & receipt will be emailed here">Email <span className="text-red-500">*</span></label>
                  <input type="email" placeholder="e.g. suji@example.com" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald-dark)]" />
                </div>
                <div>
                   <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — this field must be filled in before you can proceed">Delivery Address <span className="text-red-500">*</span></label>
                  <textarea rows={2} placeholder="Door No, Street, Area, City" value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald-dark)] resize-none" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — this field must be filled in before you can proceed">State <span className="text-red-500">*</span></label>
                    <input type="text" placeholder="e.g. Tamil Nadu" value={deliveryState} onChange={(e) => setDeliveryState(e.target.value)} className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald-dark)]" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[var(--sc-text-dim)] mb-1 flex items-center gap-1" title="Required field — this field must be filled in before you can proceed">Pincode <span className="text-red-500">*</span></label>
                    <input type="text" inputMode="numeric" pattern="\d{6}" maxLength={6} placeholder="e.g. 600001" value={deliveryPincode} onChange={(e) => setDeliveryPincode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="w-full px-3.5 py-2.5 bg-[var(--sc-surface)] border border-[var(--sc-border)]/60 rounded-xl text-xs text-[var(--sc-text)] focus:outline-none focus:border-[var(--sc-emerald-dark)]" />
                  </div>
                </div>
              </div>
              <div className="space-y-4 pt-2 border-t border-[var(--sc-border)]/40">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif font-bold text-[var(--sc-text)] text-sm flex items-center gap-2">
                    <span className="material-symbols-outlined text-[var(--sc-emerald-dark)]">payments</span>
                    Payment (₹{totalPayableNum.toLocaleString('en-IN')})
                  </h3>
                </div>
                <div className="bg-[var(--sc-surface)] p-4 rounded-2xl border border-[var(--sc-border)]/40 space-y-3">
                  <div className="flex items-center justify-between border-b border-[var(--sc-border)] pb-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xl">💳</span>
                      <div><h4 className="font-bold text-xs text-[var(--sc-text)]">Razorpay Secure Checkout</h4><p className="text-[11px] text-[var(--sc-text-dim)]">UPI, Cards, NetBanking, Wallets</p></div>
                    </div>
                    <span className="bg-emerald-50 text-emerald-800 font-bold text-[10px] px-2.5 py-1 rounded-full border border-emerald-200">100% Secure</span>
                  </div>
                  <div className="bg-[var(--sc-bg-soft)] p-3.5 rounded-xl border border-[var(--sc-border)]/30 space-y-1 text-xs">
                    {isRental && rental && (
                      <>
                        <div className="flex justify-between"><span>Rental ({formatINR(rental.rentalPerDayPerPiece)} × {rental.days} days):</span><span className="font-bold text-[var(--sc-text)]">{formatINR(rental.rentalTotal)}</span></div>
                        <div className="flex justify-between"><span>Security deposit (refundable):</span><span className="font-bold text-[var(--sc-text)]">{formatINR(rental.securityDeposit)}</span></div>
                        <div className="flex justify-between"><span>Shipping:</span><span className="font-bold text-[var(--sc-text)]">{shippingFeeNum === 0 ? 'FREE' : `₹${shippingFeeNum}`}</span></div>
                      </>
                    )}
                    <div className="flex justify-between border-t border-[var(--sc-border)] pt-1.5">
                      <span className="font-bold">Total Payable:</span>
                      <strong className="text-base text-[var(--sc-emerald-dark)]">₹{totalPayableNum.toLocaleString('en-IN')}</strong>
                    </div>
                  </div>
                </div>
              </div>
              <div className="pt-2">
                <button type="button" onClick={handleRazorpayJewelleryOrder}
                  className="w-full py-4 bg-[var(--sc-emerald-dark)] hover:bg-[var(--sc-emerald)] text-white font-bold text-sm rounded-2xl transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer">
                  <span className="material-symbols-outlined text-base leading-none shrink-0">lock</span>
                  <span>{isRental ? `PAY ₹${totalPayableNum.toLocaleString('en-IN')} & CONFIRM RENTAL` : `PAY ₹${totalPayableNum.toLocaleString('en-IN')} & PLACE ORDER`}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Confirmed Order Receipt */}
      {confirmedOrderCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in duration-300">
          <div className="bg-[var(--sc-bg-soft)] rounded-3xl p-6 md:p-8 max-w-lg w-full border border-[var(--sc-emerald)] shadow-2xl space-y-6 relative text-center max-h-[92vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => { setConfirmedOrderCard(null); setEmailStatus(null); }}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-[var(--sc-accent-warm)] hover:bg-[var(--sc-border)] text-[var(--sc-text)] flex items-center justify-center transition-colors cursor-pointer"
              title="Close"
              aria-label="Close"
            >
              <span className="material-symbols-outlined text-lg leading-none">close</span>
            </button>
            <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-3xl">check_circle</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--sc-emerald-dark)] bg-[var(--sc-emerald-dark)]/10 px-3 py-1 rounded-full">{confirmedOrderCard.isRental ? 'Rental Ref' : 'Order Ref'}: {confirmedOrderCard.ref}</span>
              <h2 className="font-serif text-2xl font-bold text-[var(--sc-text)] mt-2">{confirmedOrderCard.isRental ? 'Rental Booked Successfully!' : 'Order Placed Successfully!'}</h2>
            </div>
            <div className="bg-[var(--sc-surface)] p-4 rounded-2xl border border-[var(--sc-border)]/40 text-left space-y-3 text-xs">
              <div className="flex items-center gap-3 border-b border-[var(--sc-border)] pb-3">
                <ProductImage src={confirmedOrderCard.image} alt={confirmedOrderCard.productName} className="w-14 h-14 object-cover rounded-lg border border-[var(--sc-border)]/30" />
                <div><h4 className="font-serif font-bold text-[var(--sc-text)]">{confirmedOrderCard.productName}</h4></div>
              </div>
              <div className="space-y-1.5 text-[var(--sc-text-dim)]">
                <div className="flex justify-between"><span>{confirmedOrderCard.isRental ? 'Rental:' : 'Item Price:'}</span><span className="font-bold text-[var(--sc-text)]">{confirmedOrderCard.itemPrice}</span></div>
                {confirmedOrderCard.isRental && confirmedOrderCard.securityDeposit && (
                  <>
                    <div className="flex justify-between"><span>Security Deposit (refundable):</span><span className="font-bold text-[var(--sc-emerald-dark)]">{confirmedOrderCard.securityDeposit}</span></div>
                    {confirmedOrderCard.rentalPeriod && <div className="flex justify-between"><span>Rental Period:</span><span className="font-bold text-[var(--sc-text)]">{confirmedOrderCard.rentalPeriod}</span></div>}
                    <p className="text-[11px] text-[var(--sc-text-dim)]">{SECURITY_DEPOSIT_NOTE}</p>
                  </>
                )}
                <div className="flex justify-between"><span>Shipping:</span><span className="font-bold text-[var(--sc-emerald-dark)]">{confirmedOrderCard.shippingFee}</span></div>
                <div className="flex justify-between border-t border-[var(--sc-border)] pt-1.5 font-bold text-sm text-[var(--sc-text)]">
                  <span>Total Paid:</span><span className="text-[var(--sc-emerald-dark)]">{confirmedOrderCard.totalAmount}</span>
                </div>
                <div className="flex justify-between pt-1 text-[11px] text-[var(--sc-text-dim)]">
                  <span>Txn ID:</span><span className="font-mono font-bold text-[var(--sc-text)]">{confirmedOrderCard.transactionId}</span>
                </div>
              </div>
              <div className="bg-[var(--sc-accent-warm)] p-3 rounded-xl border border-[var(--sc-border)]/30 space-y-1 text-[11px]">
                <p className="font-bold text-[var(--sc-text)]">Deliver To:</p>
                <p className="font-semibold text-[var(--sc-emerald-dark)]">{confirmedOrderCard.clientName} ({confirmedOrderCard.phone})</p>
                <p className="text-[var(--sc-text-dim)]">{confirmedOrderCard.deliveryAddress}</p>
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
                • Customer ({confirmedOrderCard.clientEmail}): {
                  emailStatus?.clientEmailSent ? (
                    <strong className="text-emerald-900">✓ Sent via EmailJS</strong>
                  ) : (
                    <strong className="text-amber-900">⚠️ {emailStatus?.error || 'Dispatch check required'}</strong>
                  )
                }
              </p>
            </div>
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
            <div className="space-y-2 pt-1">
              <button type="button" onClick={downloadOrderReceipt}
                className="w-full py-3.5 bg-[var(--sc-emerald-dark)] hover:bg-[var(--sc-emerald)] text-white font-bold text-xs rounded-xl shadow-md flex items-center justify-center gap-2 transition-all cursor-pointer">
                <span className="material-symbols-outlined text-base">receipt_long</span>
                <span>DOWNLOAD / PRINT RECEIPT</span>
              </button>
              <button type="button" onClick={openWhatsAppOrderReceipt}
                className="w-full py-3.5 bg-[#2C6B4F] hover:bg-[#1F4D3A] text-white font-bold text-xs rounded-xl shadow-md flex items-center justify-center gap-2 transition-all cursor-pointer">
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/></svg>
                <span>SEND RECEIPT ON WHATSAPP</span>
              </button>
              <button type="button" onClick={() => { setConfirmedOrderCard(null); setEmailStatus(null); onNavigate('my-bookings'); }}
                className="w-full py-3 bg-[#171310] hover:bg-[var(--sc-emerald-dark)] text-[#f3ebd9] font-bold text-xs rounded-xl transition-all cursor-pointer">
                VIEW MY BOOKINGS
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
