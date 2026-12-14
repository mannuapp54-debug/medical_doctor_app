import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  cancelPortalInvoice,
  createPortalExpense,
  createPortalInvoice,
  createPortalRefund,
  fetchPortalExpenses,
  fetchPortalIdentity,
  fetchPortalInvoice,
  fetchPortalInvoices,
  fetchPortalPatientAppointments,
  issuePortalInvoice,
  recordPortalPayment,
  searchPortalBillingPatients,
  updatePortalRefund,
  type PaymentProvider,
} from '@/services/api';
import { DoctorButton, DoctorCard, DoctorField, DoctorMessage, doctorColors } from '@/components/doctor-portal-ui';

type BillingPatient = Awaited<ReturnType<typeof searchPortalBillingPatients>>['patients'][number];
type InvoiceDetail = Awaited<ReturnType<typeof fetchPortalInvoice>>;
type BillableAppointment = Awaited<ReturnType<typeof fetchPortalPatientAppointments>>[number];

function clinicToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatMoney(value: number) {
  return `INR ${value.toFixed(2)}`;
}

export default function BillingScreen() {
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const [identity, setIdentity] = useState<Awaited<ReturnType<typeof fetchPortalIdentity>> | null>(null);
  const [invoices, setInvoices] = useState<Awaited<ReturnType<typeof fetchPortalInvoices>>['invoices']>([]);
  const [expenses, setExpenses] = useState<Awaited<ReturnType<typeof fetchPortalExpenses>>['expenses']>([]);
  const [selectedPatient, setSelectedPatient] = useState<BillingPatient | null>(null);
  const [patientAppointments, setPatientAppointments] = useState<BillableAppointment[]>([]);
  const [selectedAppointment, setSelectedAppointment] = useState<BillableAppointment | null>(null);
  const [loadingPatientAppointments, setLoadingPatientAppointments] = useState(false);
  const [patientResults, setPatientResults] = useState<BillingPatient[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceDetail | null>(null);
  const [patientSearch, setPatientSearch] = useState('');
  const [itemType, setItemType] = useState('consultation');
  const [itemDescription, setItemDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [discount, setDiscount] = useState('0');
  const [tax, setTax] = useState('0');
  const [paymentProvider, setPaymentProvider] = useState<PaymentProvider>('cash');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('');
  const [expenseDescription, setExpenseDescription] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(clinicToday);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const appointmentRequest = useRef(0);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const currentIdentity = await fetchPortalIdentity();
      if (!currentIdentity.permissions.includes('billing.view')) {
        throw new Error('Your account does not have billing access.');
      }
      setIdentity(currentIdentity);
      const invoiceResult = await fetchPortalInvoices();
      setInvoices(invoiceResult.invoices);
      if (currentIdentity.permissions.includes('expenses.manage')) {
        const expenseResult = await fetchPortalExpenses();
        setExpenses(expenseResult.expenses);
      } else {
        setExpenses([]);
      }
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Unable to load billing data.';
      setError(message);
      if (message.toLowerCase().includes('login') || message.includes('does not have billing access')) {
        router.replace('/admin/login');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLoad = setTimeout(() => void reload(), 0);
    return () => clearTimeout(initialLoad);
  }, [reload]);

  const showInvoice = async (id: string) => {
    setError(null);
    try {
      const detail = await fetchPortalInvoice(id);
      setSelectedInvoice(detail);
      const paymentsTotal = detail.payments
        .filter((payment) => payment.status === 'succeeded' || payment.status === 'refunded')
        .reduce((sum, payment) => sum + payment.amount, 0);
      const remaining = Math.max(0, detail.invoice.total - paymentsTotal);
      setPaymentAmount(remaining.toFixed(2));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load invoice details.');
    }
  };

  const searchPatients = async () => {
    setError(null);
    try {
      const result = await searchPortalBillingPatients(patientSearch.trim());
      setPatientResults(result.patients);
      if (!result.patients.length) setNotice('No matching active patients.');
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Unable to search patients.');
    }
  };

  const selectPatient = async (patient: BillingPatient) => {
    const requestId = ++appointmentRequest.current;
    setSelectedPatient(patient);
    setSelectedAppointment(null);
    setPatientAppointments([]);
    setLoadingPatientAppointments(true);
    setError(null);
    try {
      const appointments = await fetchPortalPatientAppointments(patient.id);
      if (requestId === appointmentRequest.current) setPatientAppointments(appointments);
    } catch (appointmentsError) {
      if (requestId === appointmentRequest.current) {
        setError(appointmentsError instanceof Error
          ? appointmentsError.message
          : 'Unable to load this patient’s appointments.');
      }
    } finally {
      if (requestId === appointmentRequest.current) setLoadingPatientAppointments(false);
    }
  };

  const createInvoice = async () => {
    if (!selectedPatient || !itemDescription.trim()) {
      setError('Select a patient and enter an invoice item description.');
      return;
    }
    const parsedQuantity = Number(quantity);
    const parsedPrice = Number(unitPrice);
    const parsedDiscount = Number(discount);
    const parsedTax = Number(tax);
    if (![parsedQuantity, parsedPrice, parsedDiscount, parsedTax].every(Number.isFinite)) {
      setError('Enter valid quantity, price, discount and tax amounts.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const invoice = await createPortalInvoice({
        patientId: selectedPatient.id,
        ...(selectedAppointment ? { appointmentId: selectedAppointment.id } : {}),
        items: [{
          itemType: itemType.trim() || 'service',
          description: itemDescription.trim(),
          quantity: parsedQuantity,
          unitPrice: parsedPrice,
        }],
        discount: parsedDiscount,
        tax: parsedTax,
      });
      setNotice(`Draft ${invoice.invoiceNumber} created. Review and issue it before recording payment.`);
      setItemDescription('');
      await reload();
      await showInvoice(invoice.id);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Unable to create invoice.');
    } finally {
      setSaving(false);
    }
  };

  const issueInvoice = async () => {
    if (!selectedInvoice) return;
    setSaving(true);
    setError(null);
    try {
      const result = await issuePortalInvoice(selectedInvoice.invoice.id);
      setNotice(`Invoice ${selectedInvoice.invoice.invoiceNumber} ${result.status.replace('_', ' ')}.`);
      await reload();
      await showInvoice(selectedInvoice.invoice.id);
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : 'Unable to issue invoice.');
    } finally {
      setSaving(false);
    }
  };

  const cancelInvoice = async () => {
    if (!selectedInvoice) return;
    setSaving(true);
    setError(null);
    try {
      await cancelPortalInvoice(selectedInvoice.invoice.id);
      setNotice(`Invoice ${selectedInvoice.invoice.invoiceNumber} cancelled; its history is retained.`);
      await reload();
      await showInvoice(selectedInvoice.invoice.id);
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'Unable to cancel invoice.');
    } finally {
      setSaving(false);
    }
  };

  const recordPayment = async () => {
    if (!selectedInvoice) return;
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter a payment amount greater than zero.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await recordPortalPayment(selectedInvoice.invoice.id, {
        amount,
        provider: paymentProvider,
        providerReference: paymentReference.trim(),
      });
      setPaymentReference('');
      setNotice('Payment recorded.');
      await reload();
      await showInvoice(selectedInvoice.invoice.id);
    } catch (paymentError) {
      setError(paymentError instanceof Error ? paymentError.message : 'Unable to record payment.');
    } finally {
      setSaving(false);
    }
  };

  const createRefund = async (paymentId: string) => {
    if (!selectedInvoice) return;
    const amount = Number(refundAmount);
    if (!Number.isFinite(amount) || amount <= 0 || refundReason.trim().length < 5) {
      setError('Enter a positive refund amount and a reason of at least five characters.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createPortalRefund(paymentId, { amount, reason: refundReason.trim() });
      setRefundAmount('');
      setRefundReason('');
      setNotice('Refund request recorded as pending.');
      await showInvoice(selectedInvoice.invoice.id);
    } catch (refundError) {
      setError(refundError instanceof Error ? refundError.message : 'Unable to create refund request.');
    } finally {
      setSaving(false);
    }
  };

  const confirmRefund = async (refundId: string) => {
    if (!selectedInvoice) return;
    setSaving(true);
    setError(null);
    try {
      await updatePortalRefund(refundId, { status: 'succeeded' });
      setNotice('Refund marked as completed.');
      await reload();
      await showInvoice(selectedInvoice.invoice.id);
    } catch (refundError) {
      setError(refundError instanceof Error ? refundError.message : 'Unable to complete refund.');
    } finally {
      setSaving(false);
    }
  };

  const saveExpense = async () => {
    const amount = Number(expenseAmount);
    if (!expenseCategory.trim() || !expenseDescription.trim() || !Number.isFinite(amount) || amount <= 0) {
      setError('Enter a category, description and positive expense amount.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createPortalExpense({
        category: expenseCategory.trim(),
        description: expenseDescription.trim(),
        amount,
        date: expenseDate,
      });
      setExpenseCategory('');
      setExpenseDescription('');
      setExpenseAmount('');
      setNotice('Expense recorded.');
      await reload();
    } catch (expenseError) {
      setError(expenseError instanceof Error ? expenseError.message : 'Unable to record expense.');
    } finally {
      setSaving(false);
    }
  };

  const canCreate = Boolean(identity?.permissions.includes('billing.create'));
  const canRecordPayment = Boolean(identity?.permissions.includes('payments.record'));
  const canManageRefunds = Boolean(identity?.permissions.includes('refunds.create'));

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={[styles.content, { maxWidth: wide ? 1200 : 760 }]}>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/portal')} style={styles.back}>
          <Text style={styles.backText}>‹  Clinic portal</Text>
        </Pressable>
        <Text style={styles.eyebrow}>MANNU HEALTH CARE · BILLING</Text>
        <Text style={styles.title}>Invoices & payments</Text>
        <Text style={styles.subtitle}>{identity?.displayName || 'Manage clinic invoices, collections and expenses'}</Text>
        {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
        {notice ? <DoctorMessage>{notice}</DoctorMessage> : null}
        {loading && !identity ? <DoctorMessage>Loading billing data…</DoctorMessage> : null}

        {canCreate ? (
          <DoctorCard>
            <Text style={styles.sectionTitle}>Create invoice draft</Text>
            <DoctorField
              label="Find patient by name, phone or patient ID"
              value={patientSearch}
              onChangeText={(value) => {
                appointmentRequest.current += 1;
                setPatientSearch(value);
                setSelectedPatient(null);
                setSelectedAppointment(null);
                setPatientAppointments([]);
                setLoadingPatientAppointments(false);
              }}
              placeholder="Enter at least two characters"
            />
            <DoctorButton label="Search patients" onPress={() => void searchPatients()} disabled={patientSearch.trim().length < 2} secondary />
            {patientResults.map((patient) => (
              <Pressable
                key={patient.id}
                accessibilityRole="button"
                onPress={() => {
                  setPatientResults([]);
                  void selectPatient(patient);
                }}
                style={[styles.selectRow, selectedPatient?.id === patient.id && styles.selectedRow]}>
                <Text style={styles.patientName}>{patient.fullName}</Text>
                <Text style={styles.meta}>{patient.phone} · {patient.patientCode}</Text>
              </Pressable>
            ))}
            {selectedPatient ? (
              <DoctorMessage>Selected: {selectedPatient.fullName} · {selectedPatient.patientCode}</DoctorMessage>
            ) : null}
            {selectedPatient ? (
              <>
                <Text style={styles.label}>Unbilled appointments (optional)</Text>
                {loadingPatientAppointments ? (
                  <DoctorMessage>Loading appointments…</DoctorMessage>
                ) : patientAppointments.length ? patientAppointments.map((appointment) => (
                  <Pressable
                    key={appointment.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selectedAppointment?.id === appointment.id }}
                    onPress={() => {
                      setSelectedAppointment(appointment);
                      setItemType('consultation');
                      setItemDescription(`Consultation fee · ${appointment.doctorName} · ${appointment.date} ${appointment.time}`);
                      setQuantity('1');
                      setUnitPrice(String(appointment.fee));
                    }}
                    style={[styles.selectRow, selectedAppointment?.id === appointment.id && styles.selectedRow]}>
                    <Text style={styles.patientName}>{appointment.date} · {appointment.time}</Text>
                    <Text style={styles.meta}>
                      {appointment.doctorName} · {appointment.status.replace('_', ' ')} · {formatMoney(appointment.fee)}
                    </Text>
                  </Pressable>
                )) : (
                  <DoctorMessage>No unbilled appointments available for this patient.</DoctorMessage>
                )}
                {selectedAppointment ? (
                  <DoctorButton
                    label="Remove appointment link"
                    onPress={() => setSelectedAppointment(null)}
                    secondary
                  />
                ) : null}
              </>
            ) : null}
            <View style={[styles.formRow, wide && styles.formRowWide]}>
              <DoctorField label="Item type" value={itemType} onChangeText={setItemType} placeholder="consultation, lab, medicine" />
              <DoctorField label="Description" value={itemDescription} onChangeText={setItemDescription} placeholder="Service or product" />
            </View>
            <View style={[styles.formRow, wide && styles.formRowWide]}>
              <DoctorField label="Quantity" value={quantity} onChangeText={setQuantity} placeholder="1" />
              <DoctorField label="Unit price (INR)" value={unitPrice} onChangeText={setUnitPrice} placeholder="0.00" />
            </View>
            <View style={[styles.formRow, wide && styles.formRowWide]}>
              <DoctorField label="Discount amount (INR)" value={discount} onChangeText={setDiscount} placeholder="0.00" />
              <DoctorField label="Tax amount (INR)" value={tax} onChangeText={setTax} placeholder="0.00" />
            </View>
            <DoctorMessage>Tax is entered as an explicit amount; this form does not calculate GST or tax rates.</DoctorMessage>
            <DoctorButton
              label={saving ? 'Saving…' : 'Create draft invoice'}
              onPress={() => void createInvoice()}
              disabled={saving || !selectedPatient || !itemDescription.trim() || !unitPrice.trim()}
            />
          </DoctorCard>
        ) : null}

        <View style={[styles.mainGrid, wide && styles.mainGridWide]}>
          <View style={[styles.gridColumn, wide && styles.gridColumnWide]}>
            <DoctorCard>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Recent invoices</Text>
                <Pressable accessibilityRole="button" onPress={() => void reload()} style={styles.refresh}>
                  <Text style={styles.refreshText}>Refresh</Text>
                </Pressable>
              </View>
              {invoices.length ? invoices.map((invoice) => (
                <Pressable
                  key={invoice.id}
                  accessibilityRole="button"
                  onPress={() => void showInvoice(invoice.id)}
                  style={[styles.invoiceRow, selectedInvoice?.invoice.id === invoice.id && styles.selectedRow]}>
                  <View style={styles.invoiceTop}>
                    <Text style={styles.patientName}>{invoice.invoiceNumber}</Text>
                    <Text style={styles.status}>{invoice.status.replace('_', ' ')}</Text>
                  </View>
                  <Text style={styles.meta}>{invoice.patientName} · {invoice.createdAt}</Text>
                  <Text style={styles.amount}>{formatMoney(invoice.total)}</Text>
                </Pressable>
              )) : <DoctorMessage>{loading ? 'Loading invoices…' : 'No invoices found.'}</DoctorMessage>}
            </DoctorCard>
          </View>

          {selectedInvoice ? (
            <View style={[styles.gridColumn, wide && styles.gridColumnWide]}>
            <DoctorCard>
              <Text style={styles.sectionTitle}>Invoice details</Text>
              <Text style={styles.patientName}>{selectedInvoice.invoice.invoiceNumber}</Text>
              <Text style={styles.meta}>{selectedInvoice.invoice.patientName} · {selectedInvoice.invoice.status}</Text>
              {selectedInvoice.items.map((item) => (
                <View key={item.id} style={styles.lineItem}>
                  <Text style={styles.lineTitle}>{item.description}</Text>
                  <Text style={styles.meta}>{item.quantity} × {formatMoney(item.unitPrice)}</Text>
                  <Text style={styles.amount}>{formatMoney(item.totalPrice)}</Text>
                </View>
              ))}
              <Text style={styles.meta}>Subtotal {formatMoney(selectedInvoice.invoice.subtotal)} · Discount {formatMoney(selectedInvoice.invoice.discount)} · Tax {formatMoney(selectedInvoice.invoice.tax)}</Text>
              <Text style={styles.total}>Total {formatMoney(selectedInvoice.invoice.total)}</Text>

              {selectedInvoice.invoice.status === 'draft' && canCreate ? (
                <DoctorButton label={saving ? 'Issuing…' : 'Issue invoice'} onPress={() => void issueInvoice()} disabled={saving} />
              ) : null}
              {['draft','issued'].includes(selectedInvoice.invoice.status) && canCreate ? (
                <DoctorButton label="Cancel unpaid invoice" onPress={() => void cancelInvoice()} disabled={saving} secondary />
              ) : null}

              {canRecordPayment && ['issued','partially_paid'].includes(selectedInvoice.invoice.status) ? (
                <>
                  <Text style={styles.sectionTitle}>Record payment</Text>
                  <DoctorField label="Amount (INR)" value={paymentAmount} onChangeText={setPaymentAmount} placeholder="0.00" />
                  <Text style={styles.label}>Payment method</Text>
                  <View style={styles.providerRow}>
                    {(['cash','upi','card','bank_transfer','cheque','other'] as PaymentProvider[]).map((provider) => (
                      <Pressable
                        key={provider}
                        accessibilityRole="button"
                        accessibilityState={{ selected: paymentProvider === provider }}
                        onPress={() => setPaymentProvider(provider)}
                        style={[styles.provider, paymentProvider === provider && styles.providerSelected]}>
                        <Text style={[styles.providerText, paymentProvider === provider && styles.providerTextSelected]}>{provider.replace('_', ' ')}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <DoctorField label="Receipt/reference (required)" value={paymentReference} onChangeText={setPaymentReference} placeholder="Use receipt number for cash payments" />
                  <DoctorButton label={saving ? 'Recording…' : 'Record payment'} onPress={() => void recordPayment()} disabled={saving || !paymentAmount.trim() || !paymentReference.trim()} />
                </>
              ) : null}

              {selectedInvoice.payments.length ? (
                <View>
                  <Text style={styles.sectionTitle}>Payment history</Text>
                  {selectedInvoice.payments.map((payment) => (
                    <View key={payment.id} style={styles.historyRow}>
                      <View style={styles.invoiceTop}>
                        <Text style={styles.lineTitle}>{formatMoney(payment.amount)} · {payment.provider.replace('_', ' ')}</Text>
                        <Text style={styles.status}>{payment.status}</Text>
                      </View>
                      {payment.providerReference ? <Text style={styles.meta}>Reference: {payment.providerReference}</Text> : null}
                      <Text style={styles.meta}>{payment.receivedAt || payment.createdAt}</Text>
                      {canManageRefunds && ['succeeded','refunded'].includes(payment.status) ? (
                        <>
                          <DoctorField label="Refund amount (INR)" value={refundAmount} onChangeText={setRefundAmount} placeholder="0.00" />
                          <DoctorField label="Refund reason" value={refundReason} onChangeText={setRefundReason} placeholder="Reason for refund" />
                          <DoctorButton
                            label="Request refund"
                            onPress={() => void createRefund(payment.id)}
                            disabled={saving || !refundAmount.trim() || refundReason.trim().length < 5}
                            secondary
                          />
                        </>
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : null}

              {selectedInvoice.refunds.length ? (
                <View>
                  <Text style={styles.sectionTitle}>Refund history</Text>
                  {selectedInvoice.refunds.map((refund) => (
                    <View key={refund.id} style={styles.historyRow}>
                      <View style={styles.invoiceTop}>
                        <Text style={styles.lineTitle}>{formatMoney(refund.amount)} · {refund.status}</Text>
                        {canManageRefunds && refund.status === 'pending' ? (
                          <Pressable accessibilityRole="button" onPress={() => void confirmRefund(refund.id)} disabled={saving}>
                            <Text style={styles.refreshText}>Confirm completed</Text>
                          </Pressable>
                        ) : null}
                      </View>
                      <Text style={styles.meta}>{refund.reason}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </DoctorCard>
            </View>
          ) : null}
        </View>

        {identity?.permissions.includes('expenses.manage') ? (
          <DoctorCard>
            <Text style={styles.sectionTitle}>Clinic expenses</Text>
            <View style={[styles.formRow, wide && styles.formRowWide]}>
              <DoctorField label="Category" value={expenseCategory} onChangeText={setExpenseCategory} placeholder="Supplies, utilities, rent" />
              <DoctorField label="Description" value={expenseDescription} onChangeText={setExpenseDescription} />
            </View>
            <View style={[styles.formRow, wide && styles.formRowWide]}>
              <DoctorField label="Amount (INR)" value={expenseAmount} onChangeText={setExpenseAmount} placeholder="0.00" />
              <DoctorField label="Expense date (YYYY-MM-DD)" value={expenseDate} onChangeText={setExpenseDate} />
            </View>
            <DoctorButton label={saving ? 'Saving…' : 'Record expense'} onPress={() => void saveExpense()} disabled={saving} />
            {expenses.map((expense) => (
              <View key={expense.id} style={styles.historyRow}>
                <View style={styles.invoiceTop}>
                  <Text style={styles.lineTitle}>{expense.category} · {formatMoney(expense.amount)}</Text>
                  <Text style={styles.meta}>{expense.date}</Text>
                </View>
                <Text style={styles.meta}>{expense.description}</Text>
              </View>
            ))}
            {!expenses.length ? <DoctorMessage>No expenses recorded.</DoctorMessage> : null}
          </DoctorCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: doctorColors.background },
  content: { alignSelf: 'center', padding: 18, paddingBottom: 44, width: '100%' },
  back: { alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 12 },
  backText: { color: doctorColors.green, fontWeight: '700' },
  eyebrow: { color: doctorColors.green, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginTop: 16 },
  title: { color: doctorColors.ink, fontSize: 30, fontWeight: '800', marginTop: 6 },
  subtitle: { color: doctorColors.muted, marginBottom: 18, marginTop: 5 },
  sectionTitle: { color: doctorColors.ink, fontSize: 17, fontWeight: '800', marginBottom: 12 },
  sectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: doctorColors.ink, fontSize: 13, fontWeight: '700', marginBottom: 7 },
  formRow: { gap: 8 },
  formRowWide: { flexDirection: 'row' },
  mainGrid: { gap: 12 },
  mainGridWide: { alignItems: 'flex-start', flexDirection: 'row' },
  gridColumn: { width: '100%' },
  gridColumnWide: { flex: 1, minWidth: 0 },
  selectRow: { borderColor: doctorColors.border, borderRadius: 9, borderWidth: 1, marginVertical: 4, padding: 11 },
  selectedRow: { backgroundColor: '#E8F4F1', borderColor: doctorColors.green },
  patientName: { color: doctorColors.ink, fontSize: 15, fontWeight: '800' },
  meta: { color: doctorColors.muted, fontSize: 12, marginTop: 4 },
  refresh: { padding: 8 },
  refreshText: { color: doctorColors.green, fontSize: 13, fontWeight: '800' },
  invoiceRow: { borderColor: doctorColors.border, borderRadius: 10, borderWidth: 1, marginTop: 8, padding: 12 },
  invoiceTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  status: { color: doctorColors.green, fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },
  amount: { color: doctorColors.ink, fontSize: 15, fontWeight: '800', marginTop: 6 },
  lineItem: { borderBottomColor: doctorColors.border, borderBottomWidth: 1, paddingVertical: 10 },
  lineTitle: { color: doctorColors.ink, fontSize: 14, fontWeight: '700' },
  total: { color: doctorColors.ink, fontSize: 18, fontWeight: '900', marginBottom: 10, marginTop: 8 },
  providerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  provider: { backgroundColor: '#FFFFFF', borderColor: doctorColors.border, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  providerSelected: { backgroundColor: '#E4F3F0', borderColor: doctorColors.green },
  providerText: { color: doctorColors.muted, fontSize: 12, fontWeight: '700' },
  providerTextSelected: { color: doctorColors.green },
  historyRow: { borderTopColor: doctorColors.border, borderTopWidth: 1, marginTop: 10, paddingTop: 10 },
});
