// What was reversed? Worked out from the panel's description, e.g.
//   "Sales Reversal Credit for Failure of Transaction ID 2532131(Registration of example.com for 1 years)"
//   "...(Transfer of example.com from old Registrar along with 1 Year Renewal)"
//   "...(Renewal of Commercial SSL for 1 year against example.com)"
export type Category = "Registration" | "Renewal" | "Transfer" | "SSL" | "Other";
export const CATEGORIES: Category[] = ["Registration", "Renewal", "Transfer", "SSL", "Other"];

export function categorize(description: string): Category {
  // Only the part that says what the order was: the text after the transaction id
  const inner = (/Failure of Transaction(?:\s*ID)?\s*\d*\s*(.*)$/is.exec(description)?.[1] ?? description)
    // domain names are removed first, so a domain such as "myssl.com" or "renewal-centre.com" cannot be mistaken for the product
    .replace(/\*?\b[\w-]+(?:\.[\w-]+)+\b/g, " ");
  if (/ssl|certificate|\bagainst\b/i.test(inner)) return "SSL"; // SSL products, new or renewed or cancelled
  if (/\btransfer/i.test(inner)) return "Transfer"; // checked before Renewal: transfers say "along with 1 Year Renewal"
  if (/\brenew/i.test(inner)) return "Renewal";
  if (/\bregist/i.test(inner)) return "Registration";
  return "Other";
}
