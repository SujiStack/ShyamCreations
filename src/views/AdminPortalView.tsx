import React, { useState, useEffect } from 'react';
import Swal from 'sweetalert2';
import { ViewMode, Product, HennaBooking, JewelleryRental, JewelleryCustomer, JewelleryBooking, DisabledSlot } from '../types';
import {
  isSupabaseConfigured,
  loginSupabaseAdmin,
  logoutSupabaseAdmin,
  insertSupabaseJewellery,
  updateJewelleryByCode,
  deleteSupabaseJewellery,
  fetchSupabaseJewelleryCustomers,
  updateSupabaseJewelleryCustomerStatus,
  deleteSupabaseJewelleryCustomer,
  JEWELLERY_CUSTOMERS_TABLE_SQL,
  fetchSupabaseJewelleryBookings,
  updateSupabaseJewelleryBookingStatus,
  deleteSupabaseJewelleryBooking,
  JEWELLERY_BOOKINGS_TABLE_SQL,
  fetchSupabaseBookings,
  fetchSupabaseJewellery,
  addSupabaseDisabledSlot,
  deleteSupabaseDisabledSlot,
  testSupabaseConnection,
  fetchSiteVisitStats,
  updateSupabaseJewelleryTracking,
  SupabaseDiagnosticResult,
} from '../lib/supabaseService';
import { COURIER_OPTIONS, buildTrackingUrl } from '../lib/tracking';
import { getJewelleryCode, resolveJewelleryCode } from '../lib/productCode';
import {
  getSupabaseCredentials,
} from '../lib/supabase';
import { formatDateDDMMYY } from '../lib/dateFormat';
import { DateInputDDMMYY } from '../components/DateInputDDMMYY';
import { ProductImage } from '../components/ProductImage';

interface AdminPortalViewProps {
  products: Product[];
  hennaBookings?: HennaBooking[];
  jewelleryRentals?: JewelleryRental[];
  disabledSlots?: DisabledSlot[];
  onNavigate: (view: ViewMode) => void;
  onAddProduct: (product: Product) => void;
  onUpdateProduct: (product: Product) => void;
  onDeleteProduct: (productId: string) => void;
  onUpdateHennaBookingStatus?: (id: string, status: HennaBooking['status']) => void;
  onDeleteHennaBooking?: (id: string) => void;
  onUpdateJewelleryRentalStatus?: (id: string, status: JewelleryRental['status']) => void;
  onDeleteJewelleryRental?: (id: string) => void;
  onSelectProduct?: (product: Product) => void;
  onRefreshJewellery?: () => Promise<void>;
  onUpdateDisabledSlots?: (slots: DisabledSlot[]) => void;
}

/**
 * Random ID generator for new jewellery items — crypto-grade random UUID
 * (matches the jewellery.id UUID primary key in Supabase), with a
 * Math.random v4-style fallback for older/non-secure contexts.
 */
function generateRandomId(): string {
  const c = (globalThis as any).crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const AdminPortalView: React.FC<AdminPortalViewProps> = ({
  products,
  hennaBookings = [],
  jewelleryRentals = [],
  disabledSlots = [],
  onNavigate,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onUpdateHennaBookingStatus,
  onDeleteHennaBooking,
  onUpdateJewelleryRentalStatus,
  onDeleteJewelleryRental,
  onSelectProduct,
  onRefreshJewellery,
  onUpdateDisabledSlots,
}) => {
  // Admin Authentication State
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [adminUser, setAdminUser] = useState<any>(null);

  const [adminSection, setAdminSection] = useState<'INVENTORY' | 'HENNA' | 'RENTALS' | 'CUSTOMERS' | 'JEWELLERY_BOOKINGS' | 'SLOTS'>('INVENTORY');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | 'SALE' | 'RENTAL'>('ALL');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  // Disabled Slots State
  const [dbDisabledSlots, setDbDisabledSlots] = useState<DisabledSlot[]>(disabledSlots);
  const [newSlotDate, setNewSlotDate] = useState<string>('');
  const [newSlotTime, setNewSlotTime] = useState<string>('Morning Slot (09:00 AM - 01:00 PM)');
  const [newSlotReason, setNewSlotReason] = useState<string>('');

  // Database state fetched upon login or manual refresh
  const [dbHennaBookings, setDbHennaBookings] = useState<HennaBooking[]>(hennaBookings);
  const [dbProducts, setDbProducts] = useState<Product[]>(products);
  const [isRefreshingAll, setIsRefreshingAll] = useState<boolean>(false);

  // Sync props when parent App props change
  useEffect(() => {
    if (hennaBookings && hennaBookings.length > 0) {
      setDbHennaBookings(hennaBookings);
    }
  }, [hennaBookings]);

  // NOTE: App `products` is the paginated storefront catalogue (first page
  // only) — deliberately NOT synced into dbProducts here. The Admin list is
  // the full catalogue, loaded via refreshDbProductsFull() on login/save/
  // delete; syncing the paginated prop overwrote it with just the first
  // page, so Inventory appeared to show only a few products.

  useEffect(() => {
    if (disabledSlots) {
      setDbDisabledSlots(disabledSlots);
    }
  }, [disabledSlots]);

  // Website visit counter (site_stats table)
  const [siteVisitCount, setSiteVisitCount] = useState<number | null>(null);

  // Jewellery Customers State
  const [customersList, setCustomersList] = useState<JewelleryCustomer[]>([]);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [showSqlSchemaModal, setShowSqlSchemaModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Jewellery Bookings State (jewellery_bookings Table)
  const [jewelleryBookingsList, setJewelleryBookingsList] = useState<JewelleryBooking[]>([]);

  // Tracking / consignment details modal (AWB entry)
  const [trackingModal, setTrackingModal] = useState<{
    table: 'jewellery_customers' | 'jewellery_bookings';
    idOrRef: string;
  } | null>(null);
  const [trackCourier, setTrackCourier] = useState<string>('');
  const [trackNumber, setTrackNumber] = useState<string>('');
  const [trackUrl, setTrackUrl] = useState<string>('');
  const [isSavingTracking, setIsSavingTracking] = useState<boolean>(false);
  const [trackingMsg, setTrackingMsg] = useState<string | null>(null);

  const openTrackingModal = (
    table: 'jewellery_customers' | 'jewellery_bookings',
    idOrRef: string,
    existing?: { trackingCourier?: string; trackingNumber?: string; trackingUrl?: string }
  ) => {
    setTrackingModal({ table, idOrRef });
    setTrackCourier(existing?.trackingCourier || '');
    setTrackNumber(existing?.trackingNumber || '');
    setTrackUrl(existing?.trackingUrl || buildTrackingUrl(existing?.trackingCourier, existing?.trackingNumber) || '');
    setTrackingMsg(null);
  };

  const handleTrackCourierChange = (courier: string) => {
    setTrackCourier(courier);
    // Auto-suggest the public tracking URL for known couriers
    const auto = buildTrackingUrl(courier, trackNumber.trim());
    if (auto) setTrackUrl(auto);
  };

  const handleTrackNumberChange = (value: string) => {
    setTrackNumber(value);
    const auto = buildTrackingUrl(trackCourier, value.trim());
    if (auto) setTrackUrl(auto);
  };

  const handleSaveTracking = async () => {
    if (!trackingModal) return;
    const number = trackNumber.trim();
    if (!number && !trackUrl.trim()) {
      setTrackingMsg('Enter at least a consignment / AWB number (or a tracking URL).');
      return;
    }
    setIsSavingTracking(true);
    setTrackingMsg(null);
    const ok = await updateSupabaseJewelleryTracking(trackingModal.table, trackingModal.idOrRef, {
      trackingCourier: trackCourier,
      trackingNumber: number,
      trackingUrl: trackUrl.trim(),
    });
    setIsSavingTracking(false);
    if (!ok) {
      setTrackingMsg('Could not save tracking details. Please try again.');
      return;
    }
    const fields = { trackingCourier: trackCourier || undefined, trackingNumber: number || undefined, trackingUrl: trackUrl.trim() || undefined };
    if (trackingModal.table === 'jewellery_customers') {
      setCustomersList((prev) =>
        prev.map((c) => ((c.id || c.orderRef) === trackingModal.idOrRef ? { ...c, ...fields } : c))
      );
    } else {
      setJewelleryBookingsList((prev) =>
        prev.map((b) => ((b.id || b.bookingRef) === trackingModal.idOrRef ? { ...b, ...fields } : b))
      );
    }
    setTrackingModal(null);
  };
  const [isLoadingBookings, setIsLoadingBookings] = useState(false);
  const [showBookingsSqlModal, setShowBookingsSqlModal] = useState(false);
  const [copiedBookingsSql, setCopiedBookingsSql] = useState(false);


  // Supabase Connection & Diagnostics State (read-only — env-based config)
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<SupabaseDiagnosticResult | null>(null);
  const [configSaveMsg, setConfigSaveMsg] = useState<string | null>(null);
  const [syncToastMsg, setSyncToastMsg] = useState<string | null>(null);

  const handleOpenConfigModal = () => {
    setDiagnosticResult(null);
    setConfigSaveMsg(null);
    setShowConfigModal(true);
  };

  const handleTestConnection = async () => {
    setIsTestingConnection(true);
    setDiagnosticResult(null);
    setConfigSaveMsg(null);

    const diag = await testSupabaseConnection();
    setIsTestingConnection(false);
    setDiagnosticResult(diag);
  };

  const loadJewelleryCustomers = async () => {
    setIsLoadingCustomers(true);
    const data = await fetchSupabaseJewelleryCustomers();
    if (data) {
      setCustomersList(data);
    } else {
      // Derive from hennaBookings if table not yet populated
      const derivedFromBookings = dbHennaBookings
        .filter((b) => b.type === 'jewellery' || b.serviceCategory === 'Jewellery Rental & Sale')
        .map((b) => {
          // Match the checkout rule: ₹60 for Tamil Nadu pincodes (60–64), else ₹150.
          const addr = `${b.deliveryAddress || ''} ${b.location || ''}`;
          const isTNPIN = /\b6[0-4]\d{4}\b/.test(addr);
          const derivedShipping = b.shippingFee || (isTNPIN ? '₹60' : '₹150');
          const derivedShippingNum = parseInt(derivedShipping.replace(/[^0-9]/g, ''), 10) || 60;
          const paymentNum = b.paymentAmount ? parseInt(b.paymentAmount.replace(/[^0-9]/g, ''), 10) || 0 : 0;
          return ({
          id: b.id,
          orderRef: b.ref,
          customerName: b.clientName,
          phone: b.phone || b.wa || '9363710342',
          whatsapp: b.wa || b.phone || '9363710342',
          email: b.clientEmail || 'client@shyamcreations.com',
          deliveryAddress: b.deliveryAddress || b.location || 'Studio Pickup',
          productName: b.serviceName.replace(/\(Jewellery Order\)/gi, '').trim(),
          itemPrice: b.paymentAmount ? `₹${Math.max(0, paymentNum - derivedShippingNum).toLocaleString('en-IN')}` : '₹2,500',
          shippingFee: derivedShipping,
          totalAmount: b.paymentAmount || '₹2,550',
          paymentMethod: b.paymentMethod || 'Google Pay / UPI',
          upiTransactionId: b.transactionId || 'GPay-UTR-Verified',
          paymentStatus: 'Paid' as 'Paid',
          orderStatus: (b.status === 'Completed' ? 'Delivered' : 'Processing') as JewelleryCustomer['orderStatus'],
          notes: b.specialRequests || 'RapidShyp Dispatch',
          });
        });
      setCustomersList(derivedFromBookings);
    }
    setIsLoadingCustomers(false);
  };

  const loadJewelleryBookings = async () => {
    setIsLoadingBookings(true);
    const data = await fetchSupabaseJewelleryBookings();
    if (data && data.length > 0) {
      setJewelleryBookingsList(data);
    } else {
      // Fallback derive from hennaBookings if table not yet populated
      const derivedFromHenna: JewelleryBooking[] = dbHennaBookings
        .filter((b) => b.type === 'jewellery' || b.serviceCategory === 'Jewellery Rental & Sale')
        .map((b) => ({
          id: b.id,
          bookingRef: b.ref,
          clientName: b.clientName,
          phone: b.phone || b.wa || '9363710342',
          email: b.clientEmail || 'client@shyamcreations.com',
          productName: b.serviceName.replace(/\(Jewellery Order\)/gi, '').trim(),
          bookingType: b.serviceName.toLowerCase().includes('rental') ? 'Rental' : 'Purchase',
          startDate: b.date || new Date().toISOString().split('T')[0],
          totalPrice: b.paymentAmount || '₹2,550',
          location: b.location || b.deliveryAddress || 'Studio Pickup',
          paymentStatus: 'Paid',
          paymentMethod: b.paymentMethod || 'Google Pay / UPI',
          transactionId: b.transactionId || 'UTN-VERIFIED',
          status: b.status === 'Completed' ? 'Returned' : (b.status === 'Cancelled' ? 'Cancelled' : 'Active Rental'),
          notes: b.specialRequests || 'Jewellery Reservation',
        }));
      setJewelleryBookingsList(derivedFromHenna);
    }
    setIsLoadingBookings(false);
  };

  // Load the FULL jewellery catalogue (no pagination) into the Admin list.
  // Returns the number of items loaded (0 = fetch failed/empty, list kept).
  const refreshDbProductsFull = async (): Promise<number> => {
    const data = await fetchSupabaseJewellery();
    if (data && data.length > 0) {
      setDbProducts(data);
      return data.length;
    }
    return 0;
  };

  // Comprehensive Database Fetch Function called on Admin Login or Refresh
  const loadAllDatabaseData = async () => {
    setIsRefreshingAll(true);
    setSyncToastMsg(null);

    let fetchedJewelCount = 0;
    let fetchedHennaCount = 0;

    // 1. Fetch Henna Bookings from Database
    try {
      const hennaData = await fetchSupabaseBookings();
      if (hennaData && hennaData.length > 0) {
        setDbHennaBookings(hennaData);
        fetchedHennaCount = hennaData.length;
      }
    } catch (e) {
      console.warn('Error fetching DB Henna bookings:', e);
    }

    // 2. Fetch Jewellery Inventory from Database.
    // Refresh the storefront catalogue FIRST, then load the full Admin list
    // last — the other order let the paginated storefront refresh clobber
    // the full list (Inventory shrank to one page after login).
    try {
      if (onRefreshJewellery) {
        await onRefreshJewellery();
      }
      fetchedJewelCount = await refreshDbProductsFull();
    } catch (e) {
      console.warn('Error fetching DB Jewellery inventory:', e);
    }

    // 3. Fetch Jewellery Customers
    await loadJewelleryCustomers();

    // 4. Fetch Jewellery Bookings
    await loadJewelleryBookings();

    // 5. Fetch website visit counter
    try {
      const stats = await fetchSiteVisitStats();
      setSiteVisitCount(stats ? stats.visitCount : null);
    } catch (e) {
      console.warn('Error fetching site visit stats:', e);
    }

    setIsRefreshingAll(false);

    if (fetchedJewelCount > 0) {
      setSyncToastMsg(`✓ Synced ${fetchedJewelCount} jewellery items & ${fetchedHennaCount} bookings from Supabase database.`);
    } else {
      setSyncToastMsg(`ℹ️ Database query completed. 0 items found in 'jewellery' table (using local catalogue cache). Check Database Settings if needed.`);
    }

    setTimeout(() => {
      setSyncToastMsg(null);
    }, 5000);
  };

  useEffect(() => {
    if (isAuthenticated) {
      loadAllDatabaseData();
    }
  }, [isAuthenticated]);

  const handleUpdateBookingStatus = async (idOrRef: string, newStatus: JewelleryBooking['status']) => {
    await updateSupabaseJewelleryBookingStatus(idOrRef, newStatus);
    setJewelleryBookingsList((prev) =>
      prev.map((item) => (item.id === idOrRef || item.bookingRef === idOrRef ? { ...item, status: newStatus } : item))
    );
  };

  const handleDeleteBookingRecord = async (idOrRef: string) => {
    const res = await Swal.fire({
      icon: 'warning',
      title: 'Delete this booking?',
      text: `Jewellery booking ${idOrRef} will be permanently deleted.`,
      showCancelButton: true,
      confirmButtonText: 'Yes, delete',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#dc2626',
      cancelButtonColor: 'var(--sc-emerald)',
    });
    if (!res.isConfirmed) return;
    await deleteSupabaseJewelleryBooking(idOrRef);
    setJewelleryBookingsList((prev) => prev.filter((item) => item.id !== idOrRef && item.bookingRef !== idOrRef));
  };

  const handleUpdateCustomerStatus = async (idOrRef: string, newStatus: JewelleryCustomer['orderStatus']) => {
    await updateSupabaseJewelleryCustomerStatus(idOrRef, newStatus);
    setCustomersList((prev) =>
      prev.map((item) => (item.id === idOrRef || item.orderRef === idOrRef ? { ...item, orderStatus: newStatus } : item))
    );
  };

  const handleDeleteCustomer = async (idOrRef: string) => {
    const res = await Swal.fire({
      icon: 'warning',
      title: 'Delete this customer record?',
      text: `Customer record ${idOrRef} will be permanently deleted.`,
      showCancelButton: true,
      confirmButtonText: 'Yes, delete',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#dc2626',
      cancelButtonColor: 'var(--sc-emerald)',
    });
    if (!res.isConfirmed) return;
    await deleteSupabaseJewelleryCustomer(idOrRef);
    setCustomersList((prev) => prev.filter((item) => item.id !== idOrRef && item.orderRef !== idOrRef));
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsLoggingIn(true);

    const result = await loginSupabaseAdmin(loginEmail, loginPassword);
    setIsLoggingIn(false);

    if (result.success) {
      setIsAuthenticated(true);
      setAdminUser(result.user);
      await loadAllDatabaseData();
    } else {
      setAuthError(result.error || 'Authentication failed. Please check credentials.');
    }
  };

  const handleLogout = async () => {
    console.info('[Admin] Logout clicked');
    // Drop local admin state FIRST so the portal returns to the password
    // login screen immediately — never gate this on the sign-out network
    // call, which can stall/fail (expired token) and leave the UI stuck.
    setIsAuthenticated(false);
    setAdminUser(null);
    setLoginPassword('');
    // Then end the Supabase session (local scope) so a refresh cannot
    // restore it — the next Admin entry requires the password again.
    await logoutSupabaseAdmin();
  };


  // Form State for Add/Edit
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [formData, setFormData] = useState({
    name: '',
    category: 'Bridal' as 'Bridal' | 'Minimal' | 'Hair' | 'Royal',
    type: 'Rental' as 'Rental' | 'Sale',
    price: '₹20,000',
    rentalPriceDay: '₹1,500/day',
    stock: 4,
    stockLabel: '4 Available',
    images: ['https://lh3.googleusercontent.com/aida-public/AB6AXuBjFHTab9h762r8M6V6-ZdWjsTXARICmnrQBUgUkXVLgeu_JNQNaOfUnfMM0oeFiakmwOHEnTE6dRxQP0CJ4wpUSrmzWOCHGKYawcEG8EjCwVi2nvKrLbenZ3j_j5cwa_8rK76POfQx-E9RarHxDZQHwzoLAysDrfXnhw9e1f5NConq3ZOCilQmud9ogQz_-WNnvoTtWt6216gAnXWMHT24mMGMSHiVcElTz8hcKjxb6rdM_ELubhwLABBQXHHDHOj3bPedbyXzIODj'],
    inclusion: 'Necklace, Earrings',
  });

  const handleImageFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          setFormData((prev) => ({
            ...prev,
            images: [reader.result as string, ...prev.images],
          }));
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleAddImageUrl = () => {
    if (imageUrlInput.trim()) {
      setFormData((prev) => ({
        ...prev,
        images: [imageUrlInput.trim(), ...prev.images],
      }));
      setImageUrlInput('');
    }
  };

  const handleRemoveImage = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      images: prev.images.filter((_, i) => i !== index),
    }));
  };

  const handleOpenAddModal = () => {
    setFormData({
      name: '',
      category: 'Bridal',
      type: 'Rental',
      price: '₹20,000',
      rentalPriceDay: '₹1,500/day',
      stock: 4,
      stockLabel: '4 Available',
      images: ['https://lh3.googleusercontent.com/aida-public/AB6AXuBjFHTab9h762r8M6V6-ZdWjsTXARICmnrQBUgUkXVLgeu_JNQNaOfUnfMM0oeFiakmwOHEnTE6dRxQP0CJ4wpUSrmzWOCHGKYawcEG8EjCwVi2nvKrLbenZ3j_j5cwa_8rK76POfQx-E9RarHxDZQHwzoLAysDrfXnhw9e1f5NConq3ZOCilQmud9ogQz_-WNnvoTtWt6216gAnXWMHT24mMGMSHiVcElTz8hcKjxb6rdM_ELubhwLABBQXHHDHOj3bPedbyXzIODj'],
      inclusion: 'Necklace, Earrings',
    });
    setEditingProduct(null);
    setIsAddModalOpen(true);
  };

  const handleOpenEditModal = (prod: Product) => {
    setEditingProduct(prod);
    setFormData({
      name: prod.name,
      category: prod.category,
      type: prod.type,
      price: prod.price,
      rentalPriceDay: prod.rentalPriceDay || '',
      stock: prod.stock,
      stockLabel: prod.stockLabel,
      images: prod.images,
      inclusion: prod.inclusion,
    });
    setIsAddModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    // Success alert + card close happen only after Supabase confirms the
    // save (insertSupabaseJewellery resolves true). Local-only mode
    // (Supabase not configured) counts as saved.
    let savedToDb = !isSupabaseConfigured();
    let savedProduct: Product | null = null;
    if (editingProduct) {
      const updatedProd = {
        ...editingProduct,
        ...formData,
      };
      savedProduct = updatedProd;
      onUpdateProduct(updatedProd);

      // Edit = partial update: diff form vs original and PATCH only the
      // columns that changed, located by the recognisable JEW-… code.
      // (New products take the full-row insert in the else branch below.)
      if (isSupabaseConfigured()) {
        const patch: Record<string, any> = {};
        if (formData.name !== editingProduct.name) patch.name = formData.name;
        if (formData.category !== editingProduct.category) patch.category = formData.category;
        if (formData.type !== editingProduct.type) patch.type = formData.type;
        const newAmount = parseInt((formData.price || '').replace(/[^0-9]/g, ''), 10) || 0;
        const oldAmount = parseInt((editingProduct.price || '').replace(/[^0-9]/g, ''), 10) || 0;
        if (newAmount !== oldAmount) patch.amount = newAmount;
        if (formData.type === 'Rental') {
          if (formData.rentalPriceDay !== (editingProduct.rentalPriceDay || '')) {
            patch.rental_price_day = formData.rentalPriceDay || null;
          }
        } else if (editingProduct.type === 'Rental') {
          patch.rental_price_day = null; // switched to Sale — clear stored rate
        }
        if (formData.stock !== editingProduct.stock) patch.stock = formData.stock;
        if (formData.images?.[0] !== editingProduct.images?.[0]) patch.image = formData.images?.[0] || '';
        if (formData.inclusion !== editingProduct.inclusion) patch.inclusion = formData.inclusion || '';

        savedToDb = Object.keys(patch).length === 0
          ? true // nothing edited — no DB call needed
          : await updateJewelleryByCode(resolveJewelleryCode(editingProduct), patch, editingProduct.id);
      }
    } else {
      const newProd: Product = {
        // Random ID for new jewellery. jewellery.id is a UUID PK in Supabase,
        // so a random UUID keeps the local product id identical to the DB row
        // (stable across refresh) instead of a throwaway timestamp id that
        // gets swapped for the DB-generated UUID on the next catalogue load.
        id: generateRandomId(),
        ...formData,
      };
      newProd.productCode = getJewelleryCode(newProd.id);
      savedProduct = newProd;
      onAddProduct(newProd);

      // Insert into Supabase table if connected
      if (isSupabaseConfigured()) {
        savedToDb = await insertSupabaseJewellery({
          id: newProd.id,
          product_code: newProd.productCode,
          name: newProd.name,
          category: newProd.category,
          type: newProd.type,
          price: newProd.price,
          rental_price_day: newProd.rentalPriceDay,
          stock: newProd.stock,
          images: newProd.images,
          inclusion: newProd.inclusion,
        });
      }
    }
    if (!savedToDb) {
      // DB save failed — keep the entry card open so the admin can retry,
      // and say so instead of claiming success.
      await Swal.fire({
        icon: 'error',
        title: 'Could Not Save Product',
        text: `"${formData.name}" could not be saved to the database. Please check the Supabase connection and try again.`,
        confirmButtonColor: 'var(--sc-emerald)',
      });
      return;
    }
    // Reflect the just-saved item in the Admin list locally (already
    // confirmed in Supabase) and confirm right away — the catalogue refetch
    // (storefront page + full Admin list) runs in the background instead of
    // blocking the success message for seconds on every save.
    if (savedProduct) {
      const sp = savedProduct;
      setDbProducts((prev) =>
        prev.some((p) => p.id === sp.id)
          ? prev.map((p) => (p.id === sp.id ? sp : p))
          : [sp, ...prev]
      );
    }
    setIsAddModalOpen(false);
    void (async () => {
      try {
        if (onRefreshJewellery) await onRefreshJewellery();
        await refreshDbProductsFull();
      } catch (refreshErr) {
        console.warn('Background catalogue refresh failed:', refreshErr);
      }
    })();
    await Swal.fire({
      icon: 'success',
      title: editingProduct ? 'Product Updated' : 'Product Saved',
      text: `"${formData.name}" has been saved successfully.`,
      confirmButtonColor: 'var(--sc-emerald)',
    });
  };

  const handleDeleteProductWithSupa = async (prodId: string) => {
    onDeleteProduct(prodId);
    if (isSupabaseConfigured()) {
      await deleteSupabaseJewellery(prodId);
    }
    // Remove locally at once; sync storefront + full Admin list in background.
    setDbProducts((prev) => prev.filter((p) => p.id !== prodId));
    void (async () => {
      try {
        if (onRefreshJewellery) await onRefreshJewellery();
        await refreshDbProductsFull();
      } catch {
        /* local list already updated */
      }
    })();
  };

  const filteredProducts = dbProducts.filter((p) => {
    const matchesSearch =
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      resolveJewelleryCode(p).toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.id.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesType =
      filterType === 'ALL'
        ? true
        : filterType === 'SALE'
        ? p.type === 'Sale'
        : p.type === 'Rental';
    return matchesSearch && matchesType;
  });

  const filteredHennaBookings = dbHennaBookings.filter((b) =>
    b.clientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    b.serviceName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    b.ref.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredJewelleryRentals = jewelleryRentals.filter((r) =>
    r.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    r.ref.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Disabled slots filtered by the shared search box, keeping each slot's
  // original index so Enable (delete) removes the row actually shown.
  const filteredDisabledSlots = dbDisabledSlots
    .map((slot, idx) => ({ slot, idx }))
    .filter(({ slot }) => {
      const q = searchQuery.toLowerCase();
      return !q ||
        slot.date.toLowerCase().includes(q) ||
        formatDateDDMMYY(slot.date).toLowerCase().includes(q) ||
        slot.timeSlot.toLowerCase().includes(q) ||
        (slot.reason || '').toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const dateCompare = a.slot.date.localeCompare(b.slot.date);
      if (dateCompare !== 0) return dateCompare;
      return a.slot.timeSlot.localeCompare(b.slot.timeSlot);
    });

  // RENDER ADMIN LOGIN SCREEN IF NOT AUTHENTICATED
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[var(--sc-surface-alt)] text-[#ded8ce] flex items-center justify-center p-4 relative overflow-hidden">
        {/* Subtle Luxury Glow Effects */}
        <div className="absolute -top-32 -left-32 w-96 h-96 bg-[#E0B45F]/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-[#C08A34]/15 rounded-full blur-3xl pointer-events-none" />

        <div className="w-full max-w-md bg-[var(--sc-surface-alt-card)] border border-[#E0B45F]/30 rounded-3xl p-8 space-y-6 shadow-2xl relative z-10">
          {/* Header */}
          <div className="text-center space-y-2">
            <button
              onClick={() => onNavigate('home')}
              className="text-xs font-bold uppercase tracking-widest text-[#E0B45F] hover:underline inline-flex items-center gap-1 mb-2"
            >
              <span className="material-symbols-outlined text-sm">arrow_back</span>
              <span>Back to Main Store</span>
            </button>
            <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-[#E0B45F] to-[#C08A34] text-[var(--sc-surface-alt)] font-serif font-black text-2xl flex items-center justify-center shadow-lg">
              S
            </div>
            <h1 className="font-serif text-2xl font-bold text-white tracking-tight pt-1">
              Shyam Admin Portal
            </h1>
            {/* <p className="text-xs text-[#8A7F72]">
              Supabase Authenticated Management & Tracking
            </p> */}
          </div>

          {/* Connection Badge & Config Button */}
          {/* <div className="space-y-2">
            <div className="flex items-center justify-between bg-[var(--sc-surface-alt)] p-3 rounded-xl border border-[var(--sc-border-dark)] text-xs">
              <span className="text-[#8A7F72] font-semibold">Supabase Backend:</span>
              {isSupabaseConfigured() ? (
                <span className="text-emerald-400 font-bold flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Connected</span>
                </span>
              ) : (
                <span className="text-amber-400 font-bold flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  <span>Local Mode</span>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleOpenConfigModal}
              className="w-full py-2 px-3 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-surface-alt-card)] border border-[#E0B45F]/40 text-[#E0B45F] hover:text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-sm"
            >
              <span className="material-symbols-outlined text-sm">settings_ethernet</span>
              <span>Supabase Connection & Diagnostics</span>
            </button>
          </div> */}

          {authError && (
            <div className="space-y-2">
              <div className="p-3 bg-red-900/30 border border-red-500/40 text-red-200 text-xs rounded-xl flex items-start gap-2">
                <span className="material-symbols-outlined text-sm shrink-0 mt-0.5 text-red-400">error</span>
                <div className="space-y-1">
                  <p className="font-semibold leading-tight">{authError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleOpenConfigModal}
                className="w-full py-1.5 px-3 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[11px] font-bold rounded-lg flex items-center justify-center gap-1 cursor-pointer transition-all"
              >
                <span className="material-symbols-outlined text-xs">tune</span>
                <span>Configure Supabase Project / Test Database Connection</span>
              </button>
            </div>
          )}

          {/* Login Form */}
          <form onSubmit={handleAdminLogin} className="space-y-4">
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#8A7F72]">
                Admin Email / Username
              </label>
              <div className="relative">
                <span className="material-symbols-outlined absolute left-3 top-3 text-[#8A7F72] text-base">
                  mail
                </span>
                <input
                  type="text"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="admin@shyamcreations.com"
                  className="w-full pl-10 pr-4 py-2.5 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white placeholder-[#8A7F72] focus:outline-none focus:border-[#E0B45F]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#8A7F72]">
                Password
              </label>
              <div className="relative">
                <span className="material-symbols-outlined absolute left-3 top-3 text-[#8A7F72] text-base">
                  lock
                </span>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-4 py-2.5 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white placeholder-[#8A7F72] focus:outline-none focus:border-[#E0B45F]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full py-3 bg-[#E0B45F] hover:bg-[#D4A24C] text-[var(--sc-surface-alt)] font-bold text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer"
            >
              {isLoggingIn ? (
                <>
                  <span className="w-4 h-4 border-2 border-[var(--sc-surface-alt)] border-t-transparent rounded-full animate-spin" />
                  <span>Authenticating...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-base">login</span>
                  <span>LOGIN TO ADMIN PORTAL</span>
                </>
              )}
            </button>
          </form>

          {/* Supabase authentication notice */}
          {/* <div className="text-[11px] text-[#8A7F72] bg-[var(--sc-surface-alt)] p-3 rounded-xl border border-[var(--sc-border-dark)] space-y-1">
            <p className="font-bold text-[#E0B45F] flex items-center gap-1">
              <span className="material-symbols-outlined text-xs">verified_user</span>
              <span>Supabase Admin Login:</span>
            </p>
            <p className="text-xs text-[#b8ae9c] leading-relaxed">
              Log in with your registered Supabase administrator email and password to track orders, manage henna bookings, and update jewellery inventory.
            </p>
          </div> */}
        </div>
      </div>
    );
  }


  return (
    <div className="min-h-screen bg-[var(--sc-surface-alt)] text-[#ded8ce] flex flex-col lg:flex-row">
      {/* Sidebar Navigation */}
      <aside className="w-full lg:w-72 bg-[#14110E] border-r border-[#E0B45F]/20 p-6 flex flex-col justify-between shrink-0">
        <div className="space-y-8">
          {/* Admin Header */}
          <div className="space-y-1">
            <button
              onClick={() => onNavigate('home')}
              className="text-xs font-bold uppercase tracking-widest text-[#E0B45F] hover:underline flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-sm">arrow_back</span>
              <span>Back to Public Store</span>
            </button>
            <h2 className="font-serif text-2xl font-bold text-white tracking-tight pt-2">
              Shyam Admin
            </h2>
            <p className="text-[10px] text-[#8A7F72] uppercase tracking-widest font-bold">
              Jewellery & Henna Portal
            </p>
          </div>

          {/* Navigation Links */}
          <nav className="space-y-1 text-xs font-semibold">
            <button
              onClick={() => {
                setAdminSection('INVENTORY');
                setFilterType('ALL');
              }}
              className={`w-full text-left px-4 py-3 rounded-xl flex items-center gap-3 transition-colors ${
                adminSection === 'INVENTORY'
                  ? 'bg-[#E0B45F] text-[var(--sc-surface-alt)] font-bold shadow'
                  : 'hover:bg-[var(--sc-surface-alt-card)] text-[#ded8ce]'
              }`}
            >
              <span className="material-symbols-outlined text-base">diamond</span>
              <span>Jewellery Inventory</span>
            </button>

            <button
              onClick={() => setAdminSection('HENNA')}
              className={`w-full text-left px-4 py-3 rounded-xl flex items-center justify-between transition-colors ${
                adminSection === 'HENNA'
                  ? 'bg-[#8C5F20] text-white font-bold shadow'
                  : 'hover:bg-[var(--sc-surface-alt-card)] text-[#ded8ce]'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="material-symbols-outlined text-base">brush</span>
                <span>Henna Bookings</span>
              </span>
              <span className="px-2 py-0.5 bg-[#D4A24C]/20 text-[#D4A24C] rounded-full text-[10px]">
                {dbHennaBookings.length}
              </span>
            </button>

            <button
              onClick={() => setAdminSection('RENTALS')}
              className={`w-full text-left px-4 py-3 rounded-xl flex items-center justify-between transition-colors ${
                adminSection === 'RENTALS'
                  ? 'bg-[#C08A34] text-white font-bold shadow'
                  : 'hover:bg-[var(--sc-surface-alt-card)] text-[#ded8ce]'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="material-symbols-outlined text-base">key</span>
                <span>Active Rentals</span>
              </span>
              <span className="px-2 py-0.5 bg-white/20 text-white rounded-full text-[10px]">
                {jewelleryRentals.length}
              </span>
            </button>

            <button
              onClick={() => setAdminSection('CUSTOMERS')}
              className={`w-full text-left px-4 py-3 rounded-xl flex items-center justify-between transition-colors ${
                adminSection === 'CUSTOMERS'
                  ? 'bg-[#8C5F20] text-white font-bold shadow'
                  : 'hover:bg-[var(--sc-surface-alt-card)] text-[#ded8ce]'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="material-symbols-outlined text-base">badge</span>
                <span>Jewellery Customers</span>
              </span>
              <span className="px-2 py-0.5 bg-[#C08A34]/20 text-[#E0B45F] rounded-full text-[10px] font-bold">
                {customersList.length}
              </span>
            </button>

            <button
              onClick={() => setAdminSection('JEWELLERY_BOOKINGS')}
              className={`w-full text-left px-4 py-3 rounded-xl flex items-center justify-between transition-colors ${
                adminSection === 'JEWELLERY_BOOKINGS'
                  ? 'bg-[#8C5F20] text-white font-bold shadow'
                  : 'hover:bg-[var(--sc-surface-alt-card)] text-[#ded8ce]'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="material-symbols-outlined text-base">book_online</span>
                <span>Jewellery Bookings</span>
              </span>
              <span className="px-2 py-0.5 bg-[#C08A34]/20 text-[#E0B45F] rounded-full text-[10px] font-bold">
                {jewelleryBookingsList.length}
              </span>
            </button>
            <button
              onClick={() => setAdminSection('SLOTS')}
              className={`w-full text-left px-4 py-3 rounded-xl flex items-center justify-between transition-colors ${
                adminSection === 'SLOTS'
                  ? 'bg-[#5B3A1A] text-white font-bold shadow'
                  : 'hover:bg-[var(--sc-surface-alt-card)] text-[#ded8ce]'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="material-symbols-outlined text-base">block</span>
                <span>Slot Management</span>
              </span>
              <span className="px-2 py-0.5 bg-[#E0B45F]/20 text-[#E0B45F] rounded-full text-[10px] font-bold">
                {dbDisabledSlots.length}
              </span>
            </button>
            <button
              onClick={() => alert('WhatsApp Concierge messages synced: +91 93637 10342.')}
              className="w-full text-left px-4 py-3 rounded-xl hover:bg-[var(--sc-surface-alt-card)] text-[#ded8ce] flex items-center gap-3 transition-colors"
            >
              <span className="material-symbols-outlined text-base">chat</span>
              <span>Client Concierge</span>
            </button>

            <button
              onClick={handleOpenConfigModal}
              className="w-full text-left px-4 py-3 rounded-xl hover:bg-[var(--sc-surface-alt-card)] text-[#E0B45F] border border-[#E0B45F]/30 flex items-center justify-between transition-colors mt-2 cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <span className="material-symbols-outlined text-base">settings_ethernet</span>
                <span>Database Config</span>
              </span>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            </button>
          </nav>
        </div>

        {/* Super Administrator Avatar & Logout */}
        <div className="pt-6 border-t border-[var(--sc-surface-alt-card)] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#E0B45F] text-[var(--sc-surface-alt)] font-bold flex items-center justify-center text-sm">
              S
            </div>
            <div>
              <p className="font-serif font-bold text-xs text-white">
                {adminUser?.email || 'Shyam Admin'}
              </p>
              <p className="text-[10px] text-[#8A7F72]">Super Administrator</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="px-2.5 py-2 hover:bg-red-500/20 text-red-400 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0"
            title="Log Out Admin Session"
          >
            <span className="material-symbols-outlined text-base">logout</span>
            <span>Log Out</span>
          </button>
        </div>
      </aside>

      {/* Main Admin Content Area */}
      <main className="flex-1 p-6 md:p-10 space-y-8 overflow-x-hidden">
        {/* Sync Notification Banner */}
        {syncToastMsg && (
          <div className="p-4 bg-[#0a2f1d] border border-emerald-500/50 text-emerald-200 text-xs rounded-2xl flex items-center justify-between shadow-xl animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-emerald-400 text-base shrink-0">cloud_done</span>
              <span className="font-medium">{syncToastMsg}</span>
            </div>
            <button
              onClick={() => setSyncToastMsg(null)}
              className="text-emerald-400 hover:text-white p-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-xs">close</span>
            </button>
          </div>
        )}

        {/* Top Header Bar */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-[var(--sc-surface-alt-card)] pb-6">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
            <div className="relative w-full sm:w-80">
              <span className="material-symbols-outlined absolute left-3 top-3 text-[#8A7F72] text-lg">
                search
              </span>
              <input
                type="text"
                placeholder={
                  adminSection === 'INVENTORY'
                    ? 'Search products, Item ID (JEW-…), or categories...'
                    : adminSection === 'HENNA'
                    ? 'Search client, reference code, or package...'
                    : adminSection === 'CUSTOMERS'
                    ? 'Search customers by name, phone, order ref...'
                    : adminSection === 'JEWELLERY_BOOKINGS'
                    ? 'Search bookings by ref, client, item, or location...'
                    : adminSection === 'SLOTS'
                    ? 'Search disabled slots by date, slot, or reason...'
                    : 'Search rental items or ref codes...'
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-9 py-2.5 bg-[var(--sc-surface-alt-card)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white placeholder-[#8A7F72] focus:outline-none focus:border-[#E0B45F]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-2.5 p-0.5 text-[#8A7F72] hover:text-white cursor-pointer"
                >
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              )}
            </div>

            <button
              onClick={loadAllDatabaseData}
              disabled={isRefreshingAll}
              className="px-4 py-2.5 bg-[var(--sc-surface-alt-card)] hover:bg-[var(--sc-border-dark)] border border-[#E0B45F]/40 text-[#E0B45F] hover:text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-md"
              title="Fetch fresh data from Supabase database"
            >
              <span className={`material-symbols-outlined text-sm ${isRefreshingAll ? 'animate-spin' : ''}`}>
                refresh
              </span>
              <span>{isRefreshingAll ? 'Syncing Database...' : 'Fetch Latest DB'}</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2.5 bg-[var(--sc-surface-alt-card)] hover:bg-red-500/20 border border-red-500/40 text-red-400 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-md"
              title="Log Out Admin Session"
            >
              <span className="material-symbols-outlined text-sm">logout</span>
              <span>Log Out</span>
            </button>
          </div>

          {adminSection === 'INVENTORY' && (
            <button
              onClick={handleOpenAddModal}
              className="btn-royal px-6 py-3 bg-[#E0B45F] text-[var(--sc-surface-alt)] font-bold rounded-xl hover:bg-[#D4A24C] transition-all flex items-center gap-2 shadow-lg"
            >
              <span className="material-symbols-outlined text-base">add</span>
              <span>ADD PRODUCT</span>
            </button>
          )}

          {adminSection === 'HENNA' && (
            <button
              onClick={() => onNavigate('henna-booking')}
              className="btn-royal px-6 py-3 bg-[#D4A24C] text-[#2B231A] font-bold rounded-xl hover:bg-[#E0B45F] transition-all flex items-center gap-2 shadow-lg"
            >
              <span className="material-symbols-outlined text-base">add</span>
              <span>CREATE HENNA BOOKING</span>
            </button>
          )}
        </div>

        {/* Executive Stat Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <div className="bg-[var(--sc-surface-alt-card)] p-6 rounded-2xl border border-[var(--sc-border-dark)] space-y-2">
            <div className="flex justify-between items-center text-[#8A7F72]">
              <span className="text-xs uppercase font-bold tracking-wider">
                Active Henna Bookings
              </span>
              <span className="material-symbols-outlined text-[#E0B45F]">brush</span>
            </div>
            <p className="font-serif text-3xl font-bold text-white">
              {dbHennaBookings.length} Bookings
            </p>
            <p className="text-[11px] text-[#5F9E7D] font-semibold flex items-center gap-1">
              <span>Live client appointments</span>
            </p>
          </div>

          <div className="bg-[var(--sc-surface-alt-card)] p-6 rounded-2xl border border-[var(--sc-border-dark)] space-y-2">
            <div className="flex justify-between items-center text-[#8A7F72]">
              <span className="text-xs uppercase font-bold tracking-wider">
                Active Rentals
              </span>
              <span className="material-symbols-outlined text-[#E0B45F]">inventory_2</span>
            </div>
            <p className="font-serif text-3xl font-bold text-white">
              {jewelleryRentals.length} Rentals
            </p>
            <p className="text-[11px] text-[#D4A24C]">Insured jewellery shipments</p>
          </div>

          <div className="bg-[var(--sc-surface-alt-card)] p-6 rounded-2xl border border-[var(--sc-border-dark)] space-y-2">
            <div className="flex justify-between items-center text-[#8A7F72]">
              <span className="text-xs uppercase font-bold tracking-wider">
                Total Inventory
              </span>
              <span className="material-symbols-outlined text-[#E0B45F]">diamond</span>
            </div>
            <p className="font-serif text-3xl font-bold text-white">
              {dbProducts.length} Products
            </p>
            <p className="text-[11px] text-[#5F9E7D]">Catalogue items online</p>
          </div>

          <div className="bg-[var(--sc-surface-alt-card)] p-6 rounded-2xl border border-[var(--sc-border-dark)] space-y-2">
            <div className="flex justify-between items-center text-[#8A7F72]">
              <span className="text-xs uppercase font-bold tracking-wider">
                Website Visits
              </span>
              <span className="material-symbols-outlined text-[#E0B45F]">visibility</span>
            </div>
            <p className="font-serif text-3xl font-bold text-white">
              {siteVisitCount === null ? '—' : `${siteVisitCount.toLocaleString('en-IN')} Visits`}
            </p>
            <p className="text-[11px] text-[#8A7F72]">Total visits (every page load)</p>
          </div>
        </div>

        {/* SECTION 1: Jewellery Product Management */}
        {adminSection === 'INVENTORY' && (
          <div className="bg-[var(--sc-surface-alt-card)] rounded-2xl border border-[var(--sc-border-dark)] overflow-hidden">
            {/* Filter Bar */}
            <div className="p-6 border-b border-[var(--sc-border-dark)] flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h3 className="font-serif text-xl font-bold text-white flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#E0B45F]">diamond</span>
                  <span>Jewellery Catalogue & Inventory</span>
                </h3>
                <p className="text-xs text-[#8A7F72] mt-0.5">
                  Synchronized with Supabase `jewellery` and `products` tables ({filteredProducts.length} items)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleOpenConfigModal}
                  className="px-3.5 py-1.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] text-[#E0B45F] border border-[#E0B45F]/40 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow cursor-pointer"
                  title="Configure Supabase Database & Run Diagnostics"
                >
                  <span className="material-symbols-outlined text-sm">settings</span>
                  <span>DB Config</span>
                </button>



                <button
                  type="button"
                  onClick={async () => {
                    setIsRefreshingAll(true);
                    setSyncToastMsg(null);
                    try {
                      if (onRefreshJewellery) {
                        await onRefreshJewellery();
                      }
                      const refreshed = await fetchSupabaseJewellery();
                      if (refreshed && refreshed.length > 0) {
                        setDbProducts(refreshed);
                        setSyncToastMsg(`✓ Successfully synced ${refreshed.length} jewellery items from database 'jewellery' table!`);
                      } else {
                        setSyncToastMsg(`ℹ️ 0 items returned from Supabase table 'jewellery'. Click 'Table SQL' to check table structure and RLS policy.`);
                      }
                      setTimeout(() => setSyncToastMsg(null), 5000);
                    } catch (syncErr: any) {
                      setSyncToastMsg(`Fetch failed: ${syncErr?.message || 'Check database connection'}`);
                    } finally {
                      setIsRefreshingAll(false);
                    }
                  }}
                  disabled={isRefreshingAll}
                  className="px-3.5 py-1.5 bg-[#E0B45F] hover:bg-[#C08A34] text-[var(--sc-surface-alt)] font-bold rounded-xl text-xs transition-all flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-50"
                >
                  <span className={`material-symbols-outlined text-sm ${isRefreshingAll ? 'animate-spin' : ''}`}>
                    sync
                  </span>
                  <span>{isRefreshingAll ? 'Fetching...' : 'Fetch Supabase'}</span>
                </button>

                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3 top-2.5 text-[#8A7F72] text-base">search</span>
                  <input
                    type="text"
                    placeholder="Search name, Item ID (JEW-…), category..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-60 pl-9 pr-8 py-2 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white placeholder-[#8A7F72] focus:outline-none focus:border-[#E0B45F]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-2 p-0.5 text-[#8A7F72] hover:text-white cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-base">close</span>
                    </button>
                  )}
                </div>

                <div className="flex gap-1 bg-[var(--sc-surface-alt)] p-1 rounded-xl border border-[var(--sc-border-dark)]">
                  {(['ALL', 'SALE', 'RENTAL'] as const).map((mode) => (
                    <button
                      key={mode}
                      onClick={() => setFilterType(mode)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold tracking-wider uppercase transition-all ${
                        filterType === mode
                          ? 'bg-[#E0B45F] text-[var(--sc-surface-alt)]'
                          : 'text-[#8A7F72] hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--sc-surface-alt)] text-[#8A7F72] uppercase tracking-wider font-bold border-b border-[var(--sc-border-dark)]">
                  <tr>
                    <th className="p-4">Product Name & Item</th>
                    <th className="p-4">Category</th>
                    <th className="p-4">Type</th>
                    <th className="p-4">Pricing</th>
                    <th className="p-4">Stock Status</th>
                    <th className="p-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sc-border-dark)]">
                  {filteredProducts.map((prod) => (
                    <tr key={prod.id} className="hover:bg-[#262b28] transition-colors">
                      <td className="p-4 flex items-center gap-3">
                        <ProductImage
                          src={prod.images[0]}
                          alt={prod.name}
                          className="w-12 h-12 rounded-lg object-cover border border-[var(--sc-border-dark)]"
                        />
                        <div>
                          <p className="font-serif font-bold text-sm text-white">
                            {prod.name}
                          </p>
                          <p className="text-[10px] text-[#8A7F72] font-mono" title={prod.id}>
                            ID: {resolveJewelleryCode(prod)}
                          </p>
                        </div>
                      </td>
                      <td className="p-4 text-[#ded8ce]">{prod.category}</td>
                      <td className="p-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                            prod.type === 'Rental'
                              ? 'bg-[#E0B45F]/20 text-[#E0B45F]'
                              : 'bg-emerald-500/20 text-emerald-400'
                          }`}
                        >
                          {prod.type}
                        </span>
                      </td>
                      <td className="p-4 font-bold text-white">
                        {prod.type === 'Rental' ? prod.rentalPriceDay : prod.price}
                      </td>
                      <td className="p-4">
                        <span className="px-2.5 py-1 bg-[var(--sc-surface-alt)] text-[#ded8ce] border border-[var(--sc-border-dark)] rounded-full text-[10px] font-semibold">
                          {prod.stockLabel}
                        </span>
                      </td>
                      <td className="p-4 text-right space-x-2">
                        <button
                          onClick={() => {
                            if (onSelectProduct) onSelectProduct(prod);
                          }}
                          className="p-2 hover:bg-[var(--sc-border-dark)] rounded-lg text-emerald-400 transition-colors"
                          title="Preview Item Page"
                        >
                          <span className="material-symbols-outlined text-base">visibility</span>
                        </button>
                        <button
                          onClick={() => handleOpenEditModal(prod)}
                          className="p-2 hover:bg-[var(--sc-border-dark)] rounded-lg text-[#E0B45F] transition-colors"
                          title="Edit Item"
                        >
                          <span className="material-symbols-outlined text-base">edit</span>
                        </button>
                        <button
                          onClick={async () => {
                            const res = await Swal.fire({
                              icon: 'warning',
                              title: 'Delete this product?',
                              text: `${prod.name} (${resolveJewelleryCode(prod)}) will be permanently deleted from the catalogue.`,
                              showCancelButton: true,
                              confirmButtonText: 'Yes, delete',
                              cancelButtonText: 'Cancel',
                              confirmButtonColor: '#dc2626',
                              cancelButtonColor: 'var(--sc-emerald)',
                            });
                            if (res.isConfirmed) {
                              handleDeleteProductWithSupa(prod.id);
                            }
                          }}
                          className="p-2 hover:bg-[var(--sc-border-dark)] rounded-lg text-red-400 transition-colors"
                          title="Delete Item"
                        >
                          <span className="material-symbols-outlined text-base">delete</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 2: Henna Bookings Admin Table */}
        {adminSection === 'HENNA' && (
          <div className="bg-[var(--sc-surface-alt-card)] rounded-2xl border border-[var(--sc-border-dark)] overflow-hidden space-y-4 p-6">
            <div className="flex justify-between items-center border-b border-[var(--sc-border-dark)] pb-4">
              <h3 className="font-serif text-xl font-bold text-white flex items-center gap-2">
                <span className="material-symbols-outlined text-[#D4A24C]">brush</span>
                <span>HennaBliss Appointments Management</span>
              </h3>
              <span className="text-xs text-[#8A7F72]">
                Total Bookings: {filteredHennaBookings.length}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--sc-surface-alt)] text-[#8A7F72] uppercase tracking-wider font-bold border-b border-[var(--sc-border-dark)]">
                  <tr>
                    <th className="p-4">Client & Ref</th>
                    <th className="p-4">Package / Service</th>
                    <th className="p-4">Date & Time</th>
                    <th className="p-4">Venue Address</th>
                    <th className="p-4">Assigned Artist</th>
                    <th className="p-4">Status</th>
                    <th className="p-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sc-border-dark)]">
                  {filteredHennaBookings.map((booking) => (
                    <tr key={booking.id} className="hover:bg-[#262b28] transition-colors">
                      <td className="p-4">
                        <p className="font-bold text-white">{booking.clientName}</p>
                        <p className="text-[10px] text-[#8A7F72]">{booking.clientEmail}</p>
                        <p className="text-[10px] font-mono text-[#D4A24C]">#{booking.ref}</p>
                      </td>
                      <td className="p-4 font-serif text-sm font-semibold text-[#ded8ce]">
                        {booking.serviceName}
                      </td>
                      <td className="p-4 text-[#ded8ce]">
                        <p className="font-bold">{formatDateDDMMYY(booking.date)}</p>
                        <p className="text-[10px] text-[#8A7F72]">{booking.timeSlot}</p>
                      </td>
                      <td className="p-4 text-xs text-[#8A7F72] max-w-xs truncate">
                        {booking.location}
                      </td>
                      <td className="p-4 text-xs text-[#D4A24C]">
                        {booking.artist || 'Unassigned'}
                      </td>
                      <td className="p-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                            booking.status === 'Confirmed'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : booking.status === 'Completed'
                              ? 'bg-blue-500/20 text-blue-400'
                              : 'bg-amber-500/20 text-amber-400'
                          }`}
                        >
                          {booking.status}
                        </span>
                      </td>
                      <td className="p-4 text-right space-x-2">
                        {onUpdateHennaBookingStatus && (
                          <select
                            value={booking.status}
                            onChange={(e) =>
                              onUpdateHennaBookingStatus(
                                booking.id,
                                e.target.value as HennaBooking['status']
                              )
                            }
                            className="bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] text-[10px] text-white p-1 rounded"
                          >
                            <option value="Confirmed">Confirmed</option>
                            <option value="Rescheduled">Rescheduled</option>
                            <option value="Completed">Completed</option>
                            <option value="Cancelled">Cancelled</option>
                          </select>
                        )}
                        {onDeleteHennaBooking && (
                          <button
                            onClick={() => onDeleteHennaBooking(booking.id)}
                            className="p-1.5 hover:bg-[var(--sc-border-dark)] rounded text-red-400"
                            title="Delete"
                          >
                            <span className="material-symbols-outlined text-sm">delete</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 3: Jewellery Rentals Admin Table */}
        {adminSection === 'RENTALS' && (
          <div className="bg-[var(--sc-surface-alt-card)] rounded-2xl border border-[var(--sc-border-dark)] overflow-hidden space-y-4 p-6">
            <div className="flex justify-between items-center border-b border-[var(--sc-border-dark)] pb-4">
              <h3 className="font-serif text-xl font-bold text-white flex items-center gap-2">
                <span className="material-symbols-outlined text-[#E0B45F]">key</span>
                <span>Active Jewellery Rentals & Subscriptions</span>
              </h3>
              <span className="text-xs text-[#8A7F72]">
                Total Rentals: {filteredJewelleryRentals.length}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--sc-surface-alt)] text-[#8A7F72] uppercase tracking-wider font-bold border-b border-[var(--sc-border-dark)]">
                  <tr>
                    <th className="p-4">Product Item & Ref</th>
                    <th className="p-4">Daily Rate</th>
                    <th className="p-4">Start Date</th>
                    <th className="p-4">Return Due</th>
                    <th className="p-4">Rental Status</th>
                    <th className="p-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sc-border-dark)]">
                  {filteredJewelleryRentals.map((rental) => (
                    <tr key={rental.id} className="hover:bg-[#262b28] transition-colors">
                      <td className="p-4 flex items-center gap-3">
                        <ProductImage
                          src={rental.image}
                          alt={rental.productName}
                          className="w-12 h-12 rounded-lg object-cover border border-[var(--sc-border-dark)]"
                        />
                        <div>
                          <p className="font-serif font-bold text-sm text-white">
                            {rental.productName}
                          </p>
                          <p className="text-[10px] text-[#E0B45F] font-mono">
                            REF: {rental.ref}
                          </p>
                        </div>
                      </td>
                      <td className="p-4 font-bold text-white">{rental.dailyRate}</td>
                      <td className="p-4 text-[#ded8ce]">{formatDateDDMMYY(rental.startDate)}</td>
                      <td className="p-4 font-bold text-[#D4A24C]">{rental.returnDue}</td>
                      <td className="p-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                            rental.status === 'Active Rental'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : rental.status === 'Returned'
                              ? 'bg-blue-500/20 text-blue-400'
                              : 'bg-rose-500/20 text-rose-400'
                          }`}
                        >
                          {rental.status}
                        </span>
                      </td>
                      <td className="p-4 text-right space-x-2">
                        {onUpdateJewelleryRentalStatus && (
                          <select
                            value={rental.status}
                            onChange={(e) =>
                              onUpdateJewelleryRentalStatus(
                                rental.id,
                                e.target.value as JewelleryRental['status']
                              )
                            }
                            className="bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] text-[10px] text-white p-1 rounded"
                          >
                            <option value="Active Rental">Active Rental</option>
                            <option value="Returned">Returned</option>
                            <option value="Overdue">Overdue</option>
                          </select>
                        )}
                        {onDeleteJewelleryRental && (
                          <button
                            onClick={() => onDeleteJewelleryRental(rental.id)}
                            className="p-1.5 hover:bg-[var(--sc-border-dark)] rounded text-red-400"
                            title="Delete"
                          >
                            <span className="material-symbols-outlined text-sm">delete</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 4: Jewellery Customers & Orders Database Table */}
        {adminSection === 'CUSTOMERS' && (
          <div className="bg-[var(--sc-surface-alt-card)] rounded-2xl border border-[var(--sc-border-dark)] overflow-hidden space-y-5 p-6 shadow-xl">
            {/* Table Header Controls */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-[var(--sc-border-dark)] pb-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#E0B45F] bg-[#C08A34]/20 px-2.5 py-0.5 rounded-full border border-[#C08A34]/50">
                  Supabase Table: jewellery_customers
                </span>
                <h3 className="font-serif text-xl font-bold text-white flex items-center gap-2 mt-1">
                  <span className="material-symbols-outlined text-emerald-400">badge</span>
                  <span>Jewellery Customer Directory & Dispatch Orders</span>
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSqlSchemaModal(true)}
                  className="px-3 py-1.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] border border-[#E0B45F]/40 text-[#E0B45F] font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-sm">code</span>
                  <span>View SQL Table DDL</span>
                </button>

                <button
                  type="button"
                  onClick={loadJewelleryCustomers}
                  disabled={isLoadingCustomers}
                  className="px-3.5 py-1.5 bg-[#C08A34] hover:bg-[#D4A24C] text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <span className={`material-symbols-outlined text-sm ${isLoadingCustomers ? 'animate-spin' : ''}`}>
                    refresh
                  </span>
                  <span>Refresh DB</span>
                </button>
              </div>
            </div>

            {/* Search Filter Input */}
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3.5 top-2.5 text-[#8A7F72] text-base">
                search
              </span>
              <input
                type="text"
                placeholder="Search customers by Name, Phone, Order Ref, Address, or UPI Txn ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white placeholder-[#8A7F72] focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* Customer Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--sc-surface-alt)] text-[#8A7F72] uppercase tracking-wider font-bold border-b border-[var(--sc-border-dark)]">
                  <tr>
                    <th className="p-3.5">Customer Details</th>
                    <th className="p-3.5">Order Ref & Product</th>
                    <th className="p-3.5">Courier Address</th>
                    <th className="p-3.5">Price & Shipping</th>
                    <th className="p-3.5">UPI Payment UTR</th>
                    <th className="p-3.5">Dispatch Status</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sc-border-dark)]">
                  {customersList
                    .filter(
                      (c) =>
                        c.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        c.phone.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        c.orderRef.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        c.deliveryAddress.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        c.upiTransactionId.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        c.productName.toLowerCase().includes(searchQuery.toLowerCase())
                    )
                    .map((cust, idx) => {
                      const cleanPhone = cust.phone.replace(/[^0-9]/g, '');
                      const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(
                        `Hello ${cust.customerName}, this is Shyam Creations regarding your Jewellery Order ${cust.orderRef} (${cust.productName}).`
                      )}`;

                      return (
                        <tr key={cust.id || cust.orderRef || idx} className="hover:bg-[#262b28] transition-colors">
                          <td className="p-3.5">
                            <p className="font-bold text-white text-sm">{cust.customerName}</p>
                            <p className="text-[11px] text-[#E0B45F] font-mono mt-0.5">{cust.phone}</p>
                            {cust.email && <p className="text-[10px] text-[#8A7F72] truncate max-w-[140px]">{cust.email}</p>}
                          </td>

                          <td className="p-3.5">
                            <span className="font-mono text-[10px] font-bold text-emerald-400 bg-emerald-950/60 border border-emerald-800 px-2 py-0.5 rounded-full">
                              {cust.orderRef}
                            </span>
                            <p className="font-serif font-semibold text-white text-xs mt-1.5">
                              {cust.productName}
                            </p>
                          </td>

                          <td className="p-3.5 max-w-xs">
                            <p className="text-xs text-[#ded8ce] leading-relaxed line-clamp-2" title={cust.deliveryAddress}>
                              {cust.deliveryAddress}
                            </p>
                          </td>

                          <td className="p-3.5">
                            <p className="font-bold text-emerald-400 text-sm">{cust.totalAmount}</p>
                            <p className="text-[10px] text-[#8A7F72]">
                              Item: {cust.itemPrice} | Courier: {cust.shippingFee}
                            </p>
                            {(() => {
                              // Rental deposit is stored in the internal notes
                              // (jewellery_customers has no deposit column) —
                              // surface it here so Item + Courier = Total can
                              // be reconciled for rentals.
                              const m = (cust.notes || '').match(/security deposit (₹[\d,]+)/i);
                              return m ? (
                                <p className="text-[10px] text-amber-300 font-bold">Deposit: {m[1]} (refundable after safe return)</p>
                              ) : null;
                            })()}
                          </td>

                          <td className="p-3.5 font-mono text-[11px]">
                            <span className="bg-[var(--sc-surface-alt)] px-2 py-1 rounded border border-[var(--sc-border-dark)] text-amber-300 font-bold block w-max">
                              {cust.upiTransactionId}
                            </span>
                            <span className="text-[10px] text-emerald-400 font-semibold block mt-0.5">
                              ✓ {cust.paymentStatus} via {cust.paymentMethod}
                            </span>
                          </td>

                          <td className="p-3.5">
                            <span
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                                cust.orderStatus === 'Delivered'
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  : cust.orderStatus === 'Dispatched'
                                  ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                                  : cust.orderStatus === 'Cancelled'
                                  ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                                  : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                              }`}
                            >
                              {cust.orderStatus}
                            </span>
                            {(cust.trackingNumber || cust.trackingCourier) && (
                              <p className="text-[9px] text-blue-300 font-mono font-bold mt-1 block w-max" title={cust.trackingUrl || ''}>
                                AWB: {cust.trackingNumber || '—'}{cust.trackingCourier ? ` · ${cust.trackingCourier}` : ''}
                              </p>
                            )}
                          </td>

                          <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                            <select
                              value={cust.orderStatus}
                              onChange={(e) =>
                                handleUpdateCustomerStatus(
                                  cust.id || cust.orderRef,
                                  e.target.value as JewelleryCustomer['orderStatus']
                                )
                              }
                              className="bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] text-[10px] text-white p-1 rounded font-bold cursor-pointer"
                            >
                              <option value="Processing">Processing</option>
                              <option value="Dispatched">Dispatched</option>
                              <option value="Delivered">Delivered</option>
                              <option value="Cancelled">Cancelled</option>
                            </select>

                            <a
                              href={whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 bg-[#2C6B4F]/20 hover:bg-[#2C6B4F]/40 text-[#2C6B4F] rounded inline-flex items-center"
                              title="Chat on WhatsApp"
                            >
                              <span className="material-symbols-outlined text-sm">chat</span>
                            </a>

                            <button
                              onClick={() => openTrackingModal('jewellery_customers', cust.id || cust.orderRef, cust)}
                              className="p-1.5 bg-blue-500/15 hover:bg-blue-500/30 text-blue-400 rounded transition-colors"
                              title="Add / Edit Tracking (AWB)"
                            >
                              <span className="material-symbols-outlined text-sm">local_shipping</span>
                            </button>

                            <button
                              onClick={() => handleDeleteCustomer(cust.id || cust.orderRef)}
                              className="p-1.5 hover:bg-red-900/30 text-red-400 rounded transition-colors"
                              title="Delete Record"
                            >
                              <span className="material-symbols-outlined text-sm">delete</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                  {customersList.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-[#8A7F72] text-xs">
                        No customer orders recorded yet in `jewellery_customers`. New express checkouts will populate automatically!
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 5: Jewellery Bookings Database Table */}
        {adminSection === 'JEWELLERY_BOOKINGS' && (
          <div className="bg-[var(--sc-surface-alt-card)] rounded-2xl border border-[var(--sc-border-dark)] overflow-hidden space-y-5 p-6 shadow-xl">
            {/* Table Header Controls */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-[var(--sc-border-dark)] pb-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-blue-300 bg-blue-950/40 px-2.5 py-0.5 rounded-full border border-blue-500/40">
                  Supabase Table: jewellery_bookings
                </span>
                <h3 className="font-serif text-xl font-bold text-white flex items-center gap-2 mt-1">
                  <span className="material-symbols-outlined text-blue-400">book_online</span>
                  <span>Jewellery Rental & Order Bookings Database</span>
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBookingsSqlModal(true)}
                  className="px-3 py-1.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] border border-[#E0B45F]/40 text-[#E0B45F] font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-sm">code</span>
                  <span>View SQL Table DDL</span>
                </button>

                <button
                  type="button"
                  onClick={loadJewelleryBookings}
                  disabled={isLoadingBookings}
                  className="px-3.5 py-1.5 bg-blue-800 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <span className={`material-symbols-outlined text-sm ${isLoadingBookings ? 'animate-spin' : ''}`}>
                    refresh
                  </span>
                  <span>Refresh DB</span>
                </button>
              </div>
            </div>

            {/* Search Filter Input */}
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3.5 top-2.5 text-[#8A7F72] text-base">
                search
              </span>
              <input
                type="text"
                placeholder="Search bookings by Ref, Client Name, Phone, Item, Transaction ID, or Location..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white placeholder-[#8A7F72] focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Jewellery Bookings Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--sc-surface-alt)] text-[#8A7F72] uppercase tracking-wider font-bold border-b border-[var(--sc-border-dark)]">
                  <tr>
                    <th className="p-3.5">Booking Ref & Type</th>
                    <th className="p-3.5">Client & Contact</th>
                    <th className="p-3.5">Jewellery Piece</th>
                    <th className="p-3.5">Dates / Duration</th>
                    <th className="p-3.5">Price & Location</th>
                    <th className="p-3.5">Payment & UTR</th>
                    <th className="p-3.5">Booking Status</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sc-border-dark)]">
                  {jewelleryBookingsList
                    .filter(
                      (b) =>
                        b.bookingRef.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        b.clientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        b.phone.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        b.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                        (b.transactionId && b.transactionId.toLowerCase().includes(searchQuery.toLowerCase())) ||
                        (b.location && b.location.toLowerCase().includes(searchQuery.toLowerCase()))
                    )
                    .map((bk, idx) => {
                      const cleanPhone = bk.phone.replace(/[^0-9]/g, '');
                      const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(
                        `Hello ${bk.clientName}, this is Shyam Creations regarding your Jewellery Booking ${bk.bookingRef} (${bk.productName}).`
                      )}`;

                      return (
                        <tr key={bk.id || bk.bookingRef || idx} className="hover:bg-[#262b28] transition-colors">
                          <td className="p-3.5">
                            <span className="font-mono text-[10px] font-bold text-blue-400 bg-blue-950/60 border border-blue-800 px-2 py-0.5 rounded-full block w-max">
                              {bk.bookingRef}
                            </span>
                            <span className="text-[10px] uppercase tracking-wider text-[#E0B45F] font-bold mt-1 block">
                              {bk.bookingType || 'Rental'}
                            </span>
                          </td>

                          <td className="p-3.5">
                            <p className="font-bold text-white text-sm">{bk.clientName}</p>
                            <p className="text-[11px] text-[#E0B45F] font-mono mt-0.5">{bk.phone}</p>
                            {bk.email && <p className="text-[10px] text-[#8A7F72] truncate max-w-[130px]">{bk.email}</p>}
                          </td>

                          <td className="p-3.5 max-w-xs">
                            <p className="font-serif font-semibold text-white text-xs leading-snug">
                              {bk.productName}
                            </p>
                          </td>

                          <td className="p-3.5">
                            <p className="text-xs font-semibold text-white">{formatDateDDMMYY(bk.startDate)}</p>
                            {bk.endDate && bk.endDate !== bk.startDate && (
                              <p className="text-[10px] text-[#8A7F72]">To: {formatDateDDMMYY(bk.endDate)}</p>
                            )}
                            {bk.durationDays && bk.durationDays > 1 && (
                              <p className="text-[10px] text-amber-300 font-bold">{bk.durationDays} Days Duration</p>
                            )}
                          </td>

                          <td className="p-3.5">
                            <p className="font-bold text-emerald-400 text-sm">{bk.totalPrice}</p>
                            {bk.dailyRate && <p className="text-[10px] text-[#ded8ce]">{bk.dailyRate}</p>}
                            {bk.depositAmount && bk.depositAmount !== '₹0' && (
                              <p className="text-[10px] text-amber-300 font-bold">Deposit: {bk.depositAmount} (refundable after safe return)</p>
                            )}
                            <p className="text-[10px] text-[#8A7F72] truncate max-w-[140px]" title={bk.location}>
                              📍 {bk.location || 'Studio Pickup'}
                            </p>
                          </td>

                          <td className="p-3.5 font-mono text-[11px]">
                            <span className="bg-[var(--sc-surface-alt)] px-2 py-1 rounded border border-[var(--sc-border-dark)] text-amber-300 font-bold block w-max">
                              {bk.transactionId || 'N/A'}
                            </span>
                            <span className="text-[10px] text-emerald-400 font-semibold block mt-0.5">
                              ✓ {bk.paymentStatus || 'Confirmed'} ({bk.paymentMethod || 'UPI'})
                            </span>
                          </td>

                          <td className="p-3.5">
                            <span
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                                bk.status === 'Returned'
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  : bk.status === 'Active Rental'
                                  ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                                  : bk.status === 'Overdue'
                                  ? 'bg-red-500/20 text-red-400 border border-red-500/30 font-extrabold animate-pulse'
                                  : bk.status === 'Cancelled'
                                  ? 'bg-gray-500/20 text-gray-400 border border-gray-500/30'
                                  : 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                              }`}
                            >
                              {bk.status}
                            </span>
                            {(bk.trackingNumber || bk.trackingCourier) && (
                              <p className="text-[9px] text-blue-300 font-mono font-bold mt-1 block w-max" title={bk.trackingUrl || ''}>
                                AWB: {bk.trackingNumber || '—'}{bk.trackingCourier ? ` · ${bk.trackingCourier}` : ''}
                              </p>
                            )}
                          </td>

                          <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                            <select
                              value={bk.status}
                              onChange={(e) =>
                                handleUpdateBookingStatus(
                                  bk.id || bk.bookingRef,
                                  e.target.value as JewelleryBooking['status']
                                )
                              }
                              className="bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] text-[10px] text-white p-1 rounded font-bold cursor-pointer"
                            >
                              <option value="Active Rental">Active Rental</option>
                              <option value="Confirmed">Confirmed</option>
                              <option value="Returned">Returned</option>
                              <option value="Overdue">Overdue</option>
                              <option value="Cancelled">Cancelled</option>
                            </select>

                            <a
                              href={whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 bg-[#2C6B4F]/20 hover:bg-[#2C6B4F]/40 text-[#2C6B4F] rounded inline-flex items-center"
                              title="Chat on WhatsApp"
                            >
                              <span className="material-symbols-outlined text-sm">chat</span>
                            </a>

                            <button
                              onClick={() => openTrackingModal('jewellery_bookings', bk.id || bk.bookingRef, bk)}
                              className="p-1.5 bg-blue-500/15 hover:bg-blue-500/30 text-blue-400 rounded transition-colors"
                              title="Add / Edit Tracking (AWB)"
                            >
                              <span className="material-symbols-outlined text-sm">local_shipping</span>
                            </button>

                            <button
                              onClick={() => handleDeleteBookingRecord(bk.id || bk.bookingRef)}
                              className="p-1.5 hover:bg-red-900/30 text-red-400 rounded transition-colors"
                              title="Delete Record"
                            >
                              <span className="material-symbols-outlined text-sm">delete</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                  {jewelleryBookingsList.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-[#8A7F72] text-xs">
                        No jewellery bookings stored yet in `jewellery_bookings`. New rental reservations & package bookings will appear here automatically!
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 6: Slot Management */}
        {adminSection === 'SLOTS' && (
          <div className="bg-[var(--sc-surface-alt-card)] rounded-2xl border border-[var(--sc-border-dark)] overflow-hidden space-y-5 p-6 shadow-xl">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-[var(--sc-border-dark)] pb-4">
              <div>
                <h3 className="font-serif text-xl font-bold text-white flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#E0B45F]">block</span>
                  <span>Slot Management - Disable/Enable Time Slots</span>
                </h3>
                <p className="text-xs text-[#8A7F72] mt-0.5">
                  Disabled slots cannot be booked by customers. Manage availability for Mehendi appointments.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3 top-2.5 text-[#8A7F72] text-base">search</span>
                  <input
                    type="text"
                    placeholder="Search date, slot, or reason..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-60 pl-9 pr-8 py-2 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white placeholder-[#8A7F72] focus:outline-none focus:border-[#E0B45F]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-2 p-0.5 text-[#8A7F72] hover:text-white cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-base">close</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewSlotDate('');
                    setNewSlotTime('Morning Slot (09:00 AM - 01:00 PM)');
                    setNewSlotReason('');
                  }}
                  className="px-4 py-2 bg-[#E0B45F] text-[var(--sc-surface-alt)] font-bold text-xs rounded-xl hover:bg-[#D4A24C] transition-all flex items-center gap-2 shadow"
                >
                  <span className="material-symbols-outlined text-base">add</span>
                  <span>ADD DISABLED SLOT</span>
                </button>
              </div>
            </div>

            {/* Add Disabled Slot Form */}
            <div className="bg-[var(--sc-surface-alt)] p-4 rounded-xl border border-[var(--sc-border-dark)]">
              <h4 className="font-semibold text-white mb-3">Add New Disabled Slot</h4>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#8A7F72]">Date *</label>
                  <DateInputDDMMYY
                    required
                    value={newSlotDate}
                    onChange={setNewSlotDate}
                    min={new Date().toISOString().split('T')[0]}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#8A7F72]">Time Slot *</label>
                  <select
                    value={newSlotTime}
                    onChange={(e) => setNewSlotTime(e.target.value)}
                    className="w-full px-3 py-2 bg-[var(--sc-surface-alt-card)] border border-[var(--sc-border-dark)] rounded-lg text-white text-xs focus:outline-none focus:border-[#E0B45F]"
                  >
                    <option value="Morning Slot (09:00 AM - 01:00 PM)">Morning Slot (09:00 AM - 01:00 PM)</option>
                    <option value="Evening Slot (04:00 PM - 09:00 PM)">Evening Slot (04:00 PM - 09:00 PM)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#8A7F72]">Reason (Optional)</label>
                  <input
                    type="text"
                    value={newSlotReason}
                    onChange={(e) => setNewSlotReason(e.target.value)}
                    placeholder="e.g. Studio maintenance, Private event"
                    className="w-full px-3 py-2 bg-[var(--sc-surface-alt-card)] border border-[var(--sc-border-dark)] rounded-lg text-white text-xs focus:outline-none focus:border-[#E0B45F]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-[#8A7F72]">&nbsp;</label>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newSlotDate) return;
                      // Persist first — only commit to the UI once the slot is
                      // actually saved, otherwise the admin sees a slot that
                      // vanishes on reload (silent DB failure).
                      const saved = await addSupabaseDisabledSlot(newSlotDate, newSlotTime, newSlotReason || 'disabled');
                      if (!saved) {
                        Swal.fire({
                          icon: 'error',
                          title: 'Could Not Disable Slot',
                          text: 'The slot could not be saved to the database. Check the Supabase connection and try again.',
                          confirmButtonColor: 'var(--sc-emerald)',
                        });
                        return;
                      }
                      const newSlot: DisabledSlot = {
                        date: newSlotDate,
                        timeSlot: newSlotTime,
                        reason: newSlotReason || undefined,
                      };
                      const updated = [...dbDisabledSlots, newSlot];
                      setDbDisabledSlots(updated);
                      onUpdateDisabledSlots?.(updated);
                      setNewSlotDate('');
                      setNewSlotTime('Morning Slot (09:00 AM - 01:00 PM)');
                      setNewSlotReason('');
                    }}
                    className="w-full py-2 bg-[#E0B45F] text-[var(--sc-surface-alt)] font-bold text-xs rounded-xl hover:bg-[#D4A24C] transition-all flex items-center justify-center gap-2"
                  >
                    <span className="material-symbols-outlined text-sm">block</span>
                    <span>Disable Slot</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Disabled Slots Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--sc-surface-alt)] text-[#8A7F72] uppercase tracking-wider font-bold border-b border-[var(--sc-border-dark)]">
                  <tr>
                    <th className="p-3.5">Date</th>
                    <th className="p-3.5">Time Slot</th>
                    <th className="p-3.5">Reason</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sc-border-dark)]">
                  {dbDisabledSlots.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-[#8A7F72] text-xs">
                        No disabled slots configured. All time slots are available for booking.
                      </td>
                    </tr>
                  ) : filteredDisabledSlots.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-[#8A7F72] text-xs">
                        No disabled slots match &ldquo;{searchQuery}&rdquo;. Clear the search to see all slots.
                      </td>
                    </tr>
                  ) : (
                    filteredDisabledSlots.map(({ slot, idx }) => (
                        <tr key={idx} className="hover:bg-[#262b28] transition-colors">
                          <td className="p-3.5 font-semibold text-white">
                            {formatDateDDMMYY(slot.date)}
                          </td>
                          <td className="p-3.5 text-[#ded8ce]">
                            {slot.timeSlot}
                          </td>
                          <td className="p-3.5 text-xs text-[#8A7F72] max-w-xs truncate">
                            {slot.reason || '—'}
                          </td>
                          <td className="p-3.5">
                            <span className="px-2.5 py-1 bg-red-500/20 text-red-400 border border-red-500/30 rounded-full text-[10px] font-bold">
                              Disabled
                            </span>
                          </td>
                          <td className="p-3.5 text-right">
                            <button
                              onClick={async () => {
                                const removed = dbDisabledSlots[idx];
                                if (!removed) return;
                                // Remove from the DB first; only update the
                                // UI once the delete is confirmed so a
                                // silently-failed re-enable can't resurrect
                                // the slot on the next load.
                                const deleted = await deleteSupabaseDisabledSlot(removed.date, removed.timeSlot);
                                if (!deleted) {
                                  Swal.fire({
                                    icon: 'error',
                                    title: 'Could Not Enable Slot',
                                    text: 'The slot is still disabled in the database. Check the Supabase connection and try again.',
                                    confirmButtonColor: 'var(--sc-emerald)',
                                  });
                                  return;
                                }
                                const updated = dbDisabledSlots.filter((_, i) => i !== idx);
                                setDbDisabledSlots(updated);
                                onUpdateDisabledSlots?.(updated);
                              }}
                              className="p-1.5 hover:bg-green-500/20 text-green-400 rounded transition-colors"
                              title="Enable Slot (Remove from disabled list)"
                            >
                              <span className="material-symbols-outlined text-sm">check_circle</span>
                            </button>
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      {/* Add / Edit Product Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-[var(--sc-surface-alt-card)] border border-[var(--sc-border-dark)] text-[#ded8ce] rounded-2xl max-w-xl w-full p-6 space-y-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-[var(--sc-border-dark)] pb-4">
              <h3 className="font-serif text-xl font-bold text-white">
                {editingProduct ? 'Edit Product Item' : 'Add New Jewellery Item'}
              </h3>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 hover:bg-[var(--sc-border-dark)] rounded-full text-[#8A7F72]"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-5 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-[#8A7F72] uppercase">Product Name</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full p-3 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-lg text-white"
                />
              </div>

              {/* JEWELLERY IMAGE UPLOADER & URL SECTION */}
              <div className="space-y-3 bg-[var(--sc-surface-alt)] p-4 rounded-xl border border-[var(--sc-border-dark)]">
                <label className="font-bold text-[#E0B45F] uppercase flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm">add_a_photo</span>
                    <span>Jewellery Image(s)</span>
                  </span>
                  <span className="text-[10px] text-[#8A7F72] font-normal lowercase">
                    ({formData.images.length} image{formData.images.length === 1 ? '' : 's'})
                  </span>
                </label>

                {/* File Upload & URL Inputs Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Option A: Upload Device File */}
                  <div className="space-y-1">
                    <span className="text-[10px] text-[#8A7F72] font-bold uppercase">
                      Option 1: Upload File from Device
                    </span>
                    <label className="flex items-center justify-center gap-2 p-3 bg-[var(--sc-surface-alt-card)] border border-dashed border-[#E0B45F]/50 hover:border-[#E0B45F] rounded-lg cursor-pointer transition-colors text-white text-xs">
                      <span className="material-symbols-outlined text-base text-[#E0B45F]">
                        upload_file
                      </span>
                      <span>Choose Image File...</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleImageFileUpload}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {/* Option B: Enter Web URL */}
                  <div className="space-y-1">
                    <span className="text-[10px] text-[#8A7F72] font-bold uppercase">
                      Option 2: Paste Image URL
                    </span>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={imageUrlInput}
                        onChange={(e) => setImageUrlInput(e.target.value)}
                        className="flex-1 p-2.5 bg-[var(--sc-surface-alt-card)] border border-[var(--sc-border-dark)] rounded-lg text-white placeholder-[#8A7F72]"
                      />
                      <button
                        type="button"
                        onClick={handleAddImageUrl}
                        className="px-3 py-2 bg-[#E0B45F] text-[var(--sc-surface-alt)] font-bold rounded-lg shrink-0 hover:bg-[#D4A24C] transition-colors"
                      >
                        Add URL
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Image Thumbnails Preview */}
                {formData.images.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-[var(--sc-border-dark)]">
                    <span className="text-[10px] text-[#8A7F72] font-bold uppercase">
                      Current Images Preview:
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {formData.images.map((img, idx) => (
                        <div
                          key={idx}
                          className="relative group w-20 h-20 rounded-lg overflow-hidden border border-[var(--sc-border-dark)] bg-[var(--sc-surface-alt-card)]"
                        >
                          <ProductImage
                            src={img}
                            alt={`Jewellery image ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                          {idx === 0 && (
                            <span className="absolute bottom-0 inset-x-0 bg-[#E0B45F] text-[var(--sc-surface-alt)] text-[8px] font-bold text-center py-0.5">
                              Main Cover
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveImage(idx)}
                            className="absolute top-1 right-1 p-1 bg-red-600/90 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Remove image"
                          >
                            <span className="material-symbols-outlined text-xs block">close</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="font-bold text-[#8A7F72] uppercase">Category</label>
                  <select
                    value={formData.category}
                    onChange={(e) =>
                      setFormData({ ...formData, category: e.target.value as any })
                    }
                    className="w-full p-3 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-lg text-white"
                  >
                    <option value="Bridal">Bridal</option>
                    <option value="Minimal">Minimal</option>
                    <option value="Hair">Hair</option>
                    <option value="Royal">Royal</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-[#8A7F72] uppercase">Type</label>
                  <select
                    value={formData.type}
                    onChange={(e) =>
                      setFormData({ ...formData, type: e.target.value as any })
                    }
                    className="w-full p-3 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-lg text-white"
                  >
                    <option value="Rental">Rental</option>
                    <option value="Sale">Sale</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-[#8A7F72] uppercase">Price (Purchase Amount)</label>
                  <input
                    type="text"
                    required
                    value={formData.price}
                    onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                    className="w-full p-3 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-lg text-white"
                  />
                </div>

                {formData.type === 'Rental' && (
                  <div className="space-y-1">
                    <label className="font-bold text-[#8A7F72] uppercase">Rental Rate (per day)</label>
                    <input
                      type="text"
                      value={formData.rentalPriceDay}
                      onChange={(e) =>
                        setFormData({ ...formData, rentalPriceDay: e.target.value })
                      }
                      className="w-full p-3 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-lg text-white"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="font-bold text-[#8A7F72] uppercase">Available Stock Count</label>
                  <input
                    type="number"
                    min={0}
                    value={formData.stock}
                    onChange={(e) => {
                      const count = parseInt(e.target.value) || 0;
                      setFormData({
                        ...formData,
                        stock: count,
                        stockLabel: count > 0 ? `${count} Available` : 'Out of Stock',
                      });
                    }}
                    className="w-full p-3 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-lg text-white"
                  />
                </div>

              </div>

              <div className="border-t border-[var(--sc-border-dark)] pt-4 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-5 py-2.5 bg-[var(--sc-surface-alt)] text-white rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-royal px-6 py-2.5 bg-[#E0B45F] text-[var(--sc-surface-alt)] font-bold rounded-lg"
                >
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SQL TABLE SCHEMA (DDL) MODAL FOR jewellery_customers */}
      {showSqlSchemaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[var(--sc-surface-alt-card)] rounded-3xl p-6 md:p-8 max-w-2xl w-full border border-[#E0B45F]/50 shadow-2xl space-y-5 relative">
            <div className="flex justify-between items-start border-b border-[var(--sc-border-dark)] pb-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#E0B45F] bg-[#E0B45F]/10 px-2.5 py-0.5 rounded-full border border-[#E0B45F]/30">
                  PostgreSQL DDL Query
                </span>
                <h3 className="font-serif text-xl font-bold text-white mt-1">
                  `jewellery_customers` Table Schema
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSqlSchemaModal(false)}
                className="p-1.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] rounded-full text-white transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <p className="text-xs text-[#ded8ce] leading-relaxed">
              Copy and execute the following SQL script in your <strong className="text-[#E0B45F]">Supabase SQL Editor</strong> to initialize or reset the customer details table:
            </p>

            <div className="relative">
              <pre className="bg-[#14110E] p-4 rounded-2xl border border-[var(--sc-border-dark)] text-xs font-mono text-emerald-300 max-h-64 overflow-y-auto whitespace-pre-wrap selection:bg-emerald-900 selection:text-white">
                {JEWELLERY_CUSTOMERS_TABLE_SQL}
              </pre>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(JEWELLERY_CUSTOMERS_TABLE_SQL);
                  setCopiedSql(true);
                  setTimeout(() => setCopiedSql(false), 2500);
                }}
                className="absolute top-3 right-3 px-3 py-1.5 bg-[#E0B45F] hover:bg-[#C08A34] text-[var(--sc-surface-alt)] font-bold text-xs rounded-xl shadow transition-all flex items-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">content_copy</span>
                <span>{copiedSql ? '✓ COPIED!' : 'Copy SQL'}</span>
              </button>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowSqlSchemaModal(false)}
                className="px-5 py-2.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] text-white font-bold text-xs rounded-xl border border-[var(--sc-border-dark)] cursor-pointer"
              >
                Close Modal
              </button>
            </div>
          </div>
        </div>
      )}
      {/* SQL TABLE SCHEMA (DDL) MODAL FOR jewellery_bookings */}
      {showBookingsSqlModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[var(--sc-surface-alt-card)] rounded-3xl p-6 md:p-8 max-w-2xl w-full border border-blue-500/50 shadow-2xl space-y-5 relative">
            <div className="flex justify-between items-start border-b border-[var(--sc-border-dark)] pb-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-blue-300 bg-blue-950/40 px-2.5 py-0.5 rounded-full border border-blue-500/40">
                  PostgreSQL DDL Query
                </span>
                <h3 className="font-serif text-xl font-bold text-white mt-1">
                  `jewellery_bookings` Table Schema
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBookingsSqlModal(false)}
                className="p-1.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] rounded-full text-white transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <p className="text-xs text-[#ded8ce] leading-relaxed">
              Copy and execute the following SQL script in your <strong className="text-blue-400">Supabase SQL Editor</strong> to initialize or reset the jewellery bookings table:
            </p>

            <div className="relative">
              <pre className="bg-[#14110E] p-4 rounded-2xl border border-[var(--sc-border-dark)] text-xs font-mono text-blue-300 max-h-64 overflow-y-auto whitespace-pre-wrap selection:bg-blue-900 selection:text-white">
                {JEWELLERY_BOOKINGS_TABLE_SQL}
              </pre>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(JEWELLERY_BOOKINGS_TABLE_SQL);
                  setCopiedBookingsSql(true);
                  setTimeout(() => setCopiedBookingsSql(false), 2500);
                }}
                className="absolute top-3 right-3 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow transition-all flex items-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">content_copy</span>
                <span>{copiedBookingsSql ? '✓ COPIED!' : 'Copy SQL'}</span>
              </button>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowBookingsSqlModal(false)}
                className="px-5 py-2.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] text-white font-bold text-xs rounded-xl border border-[var(--sc-border-dark)] cursor-pointer"
              >
                Close Modal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUPABASE CONNECTION & DIAGNOSTICS MODAL */}
      {showConfigModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-[var(--sc-surface-alt-card)] rounded-3xl p-6 md:p-8 max-w-2xl w-full border border-[#E0B45F]/60 shadow-2xl space-y-6 relative my-8">
            <div className="flex justify-between items-start border-b border-[var(--sc-border-dark)] pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#E0B45F]/10 border border-[#E0B45F]/30 flex items-center justify-center text-[#E0B45F]">
                  <span className="material-symbols-outlined text-xl">database</span>
                </div>
                <div>
                  <h3 className="font-serif text-xl font-bold text-white">
                    Supabase Connection & Diagnostics
                  </h3>
                  <p className="text-xs text-[#8A7F72]">
                    Diagnose database reachability and table access — credentials come from environment variables
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="p-1.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] rounded-full text-white transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            {configSaveMsg && (
              <div className="p-3 bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 text-xs rounded-xl flex items-center gap-2">
                <span className="material-symbols-outlined text-sm text-emerald-400">check_circle</span>
                <span>{configSaveMsg}</span>
              </div>
            )}

            {/* Environment configuration (read-only) */}
            <div className="space-y-4">
              <div className="bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-2xl p-4 text-xs space-y-2">
                <p className="font-bold text-[#E0B45F] flex items-center gap-1.5"><span className="material-symbols-outlined text-sm">lock</span>Configuration comes from environment variables</p>
                <p className="text-[#8A7F72] leading-relaxed">
                  The app reads <code className="text-blue-300">VITE_SUPABASE_URL</code> and <code className="text-blue-300">VITE_SUPABASE_ANON_KEY</code> from the environment
                  (local <code className="text-blue-300">.env</code> or the hosting dashboard env vars). Nothing is stored in the browser.
                </p>
                <div className="flex items-center justify-between border-t border-[var(--sc-border-dark)] pt-2">
                  <span className="text-[#8A7F72]">Current status:</span>
                  {getSupabaseCredentials().isConfigured ? (
                    <span className="text-emerald-400 font-bold">Configured & Connected</span>
                  ) : (
                    <span className="text-amber-400 font-bold">Not configured</span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={isTestingConnection}
                  className="px-5 py-2.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] border border-[#E0B45F]/40 text-[#E0B45F] hover:text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span className={`material-symbols-outlined text-sm ${isTestingConnection ? 'animate-spin' : ''}`}>
                    {isTestingConnection ? 'refresh' : 'network_check'}
                  </span>
                  <span>{isTestingConnection ? 'Running Diagnostics...' : 'Test Connection & Tables'}</span>
                </button>
              </div>
            </div>

            {/* Diagnostic Results Card */}
            {diagnosticResult && (
              <div className="bg-[#14110E] p-5 rounded-2xl border border-[var(--sc-border-dark)] space-y-4 animate-in fade-in">
                <div className="flex items-center justify-between border-b border-[var(--sc-surface-alt-card)] pb-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#E0B45F] flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm">troubleshoot</span>
                    <span>Diagnostic Health Check</span>
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    diagnosticResult.status === 'OK'
                      ? 'bg-[#C08A34]/20 text-[#E0B45F] border border-emerald-500/30'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  }`}>
                    {diagnosticResult.status}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-[var(--sc-surface-alt)] rounded-xl border border-[var(--sc-border-dark)] space-y-1">
                    <span className="text-[10px] uppercase font-bold text-[#8A7F72]">Configured URL</span>
                    <p className="font-mono text-white truncate text-[11px]">{diagnosticResult.url}</p>
                    <p className="text-[11px] flex items-center gap-1">
                      {diagnosticResult.isConfigured ? (
                        <span className="text-emerald-400 font-bold">✓ Valid URL Format</span>
                      ) : (
                        <span className="text-red-400 font-bold">✕ Not configured</span>
                      )}
                    </p>
                  </div>

                  <div className="p-3 bg-[var(--sc-surface-alt)] rounded-xl border border-[var(--sc-border-dark)] space-y-1">
                    <span className="text-[10px] uppercase font-bold text-[#8A7F72]">Network Reachable</span>
                    <p className="font-semibold text-white">
                      {diagnosticResult.isReachable ? 'Online & Pingable' : 'Offline / Unreachable'}
                    </p>
                    <p className="text-[11px] flex items-center gap-1">
                      {diagnosticResult.isReachable ? (
                        <span className="text-emerald-400 font-bold">✓ Connected to server</span>
                      ) : (
                        <span className="text-red-400 font-bold">✕ Network Error / CORS</span>
                      )}
                    </p>
                  </div>

                  <div className="p-3 bg-[var(--sc-surface-alt)] rounded-xl border border-[var(--sc-border-dark)] space-y-1">
                    <span className="text-[10px] uppercase font-bold text-[#8A7F72]">Table `jewellery`</span>
                    <p className="font-semibold text-white">
                      {diagnosticResult.jewelleryTableExists ? 'Table Found' : 'Table Not Found'}
                    </p>
                    <p className="text-[11px] text-[#ded8ce]">
                      {diagnosticResult.jewelleryRowCount !== undefined ? (
                        <span className="text-emerald-400 font-bold">
                          ✓ {diagnosticResult.jewelleryRowCount} items ready
                        </span>
                      ) : (
                        <span className="text-amber-400 font-semibold">{diagnosticResult.error || 'Check DDL schema'}</span>
                      )}
                    </p>
                  </div>

                  <div className="p-3 bg-[var(--sc-surface-alt)] rounded-xl border border-[var(--sc-border-dark)] space-y-1">
                    <span className="text-[10px] uppercase font-bold text-[#8A7F72]">Table `bookings`</span>
                    <p className="font-semibold text-white">
                      {diagnosticResult.bookingsTableExists ? 'Table Found' : 'Table Not Found'}
                    </p>
                    <p className="text-[11px] text-[#ded8ce]">
                      {diagnosticResult.bookingsRowCount !== undefined ? (
                        <span className="text-emerald-400 font-bold">
                          ✓ {diagnosticResult.bookingsRowCount} bookings loaded
                        </span>
                      ) : (
                        <span className="text-[#8A7F72]">Awaiting first booking</span>
                      )}
                    </p>
                  </div>
                </div>

                {diagnosticResult.suggestion && (
                  <div className="p-3.5 bg-amber-950/40 border border-amber-500/40 rounded-xl space-y-1.5 text-xs text-amber-200">
                    <p className="font-bold flex items-center gap-1.5 text-amber-300">
                      <span className="material-symbols-outlined text-sm">lightbulb</span>
                      <span>Actionable Recommendation:</span>
                    </p>
                    <p className="text-[11px] leading-relaxed text-[#ded8ce]">
                      {diagnosticResult.suggestion}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="px-5 py-2 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] text-white font-bold text-xs rounded-xl border border-[var(--sc-border-dark)] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TRACKING / CONSIGNMENT MODAL (AWB entry) */}
      {trackingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="bg-[var(--sc-surface-alt-card)] rounded-2xl max-w-md w-full border border-blue-500/40 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--sc-border-dark)] p-4">
              <h3 className="font-serif font-bold text-white flex items-center gap-2">
                <span className="material-symbols-outlined text-blue-400 text-xl">local_shipping</span>
                Shipment Tracking (AWB)
              </h3>
              <button
                type="button"
                onClick={() => setTrackingModal(null)}
                className="p-1.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] rounded-full text-white transition-colors cursor-pointer"
                aria-label="Close"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-[#8A7F72] uppercase tracking-wider mb-1.5">Courier / Carrier</label>
                <select
                  value={trackCourier}
                  onChange={(e) => handleTrackCourierChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white focus:outline-none focus:border-blue-500"
                >
                  <option value="">Select courier…</option>
                  {COURIER_OPTIONS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#8A7F72] uppercase tracking-wider mb-1.5">Consignment / AWB Number</label>
                <input
                  type="text"
                  value={trackNumber}
                  onChange={(e) => handleTrackNumberChange(e.target.value)}
                  placeholder="e.g. 1234567890123"
                  autoFocus
                  className="w-full px-3.5 py-2.5 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white font-mono placeholder-[#8A7F72] focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#8A7F72] uppercase tracking-wider mb-1.5">Tracking URL <span className="font-normal normal-case text-[#5F9E7D]">(auto-filled when we know the courier — editable)</span></label>
                <input
                  type="url"
                  value={trackUrl}
                  onChange={(e) => setTrackUrl(e.target.value)}
                  placeholder="https://… (paste your courier's tracking link if different)"
                  className="w-full px-3.5 py-2.5 bg-[var(--sc-surface-alt)] border border-[var(--sc-border-dark)] rounded-xl text-xs text-white font-mono placeholder-[#8A7F72] focus:outline-none focus:border-blue-500"
                />
                <p className="text-[10px] text-[#8A7F72] mt-1.5 leading-snug">The customer sees a <span className="text-[#E0B45F] font-bold">Track Now</span> button on their My Bookings page once this is saved.</p>
              </div>
              {trackingMsg && (
                <p className="text-[11px] text-amber-300 font-semibold bg-amber-950/40 border border-amber-800/60 rounded-lg px-3 py-2">{trackingMsg}</p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setTrackingModal(null)}
                  className="px-4 py-2.5 bg-[var(--sc-surface-alt)] hover:bg-[var(--sc-border-dark)] text-white font-bold text-xs rounded-xl border border-[var(--sc-border-dark)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveTracking}
                  disabled={isSavingTracking}
                  className="px-5 py-2.5 bg-blue-500 hover:bg-blue-400 disabled:opacity-60 text-[#10233a] font-bold text-xs rounded-xl shadow transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <span className={`material-symbols-outlined text-sm ${isSavingTracking ? 'animate-spin' : ''}`}>{isSavingTracking ? 'refresh' : 'save'}</span>
                  <span>{isSavingTracking ? 'Saving…' : 'Save Tracking'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
