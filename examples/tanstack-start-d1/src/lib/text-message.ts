export async function sendTextMessage(toPhoneNumber: string, body: string): Promise<void> {
  console.log(`[Text message] To: ${toPhoneNumber}

${body}
`)
}
