/** Charges one invoice and returns it marked paid. */
export async function chargeInvoice(invoice, gateway) {
  const charge = await gateway.createCharge({ customerId: invoice.customerId, cents: invoice.cents });
  return { ...invoice, status: 'paid', chargeId: charge.id };
}
