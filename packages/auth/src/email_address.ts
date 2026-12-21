export function verifyAccountIdentifierEmailAddressPattern(email: string): boolean {
  if (email.length > 100) {
    return false;
  }
  const parts = email.split("@");
  if (parts.length !== 2) {
    return false;
  }
  const localPartAllowed = verifyEmailAddressLocalPart(parts[0]!);
  if (!localPartAllowed) {
    return false;
  }
  const domainPartAllowed = verifyEmailAddressDomainPart(parts[1]!);
  return domainPartAllowed;
}

function verifyEmailAddressLocalPart(part: string): boolean {
  if (part.length < 1) {
    return false;
  }
  for (const char of part) {
    if (char >= "a" && char <= "z") {
      continue;
    }
    if (char >= "0" && char <= "9") {
      continue;
    }
    if (char === "." || char === "-" || char === "_" || char === "+") {
      continue;
    }
    return false;
  }
  return true;
}

function verifyEmailAddressDomainPart(part: string): boolean {
  if (part.length < 1) {
    return false;
  }
  let periodIncluded = false;
  for (const char of part) {
    if (char >= "a" && char <= "z") {
      continue;
    }
    if (char >= "0" && char <= "9") {
      continue;
    }
    if (char === ".") {
      periodIncluded = true;
      continue;
    }
    if (char === "-" || char === "_") {
      continue;
    }
    return false;
  }
  if (!periodIncluded) {
    return false;
  }
  if (part[0] === "." || part[part.length - 1] === ".") {
    return false;
  }
  return true;
}
