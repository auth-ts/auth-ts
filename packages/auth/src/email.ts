export type SendEmail = (toEmailAddress: string, subject: string, body: string) => Promise<void>;

export const stdoutSendEmail: SendEmail = async (toEmailAddress, subject, body) => {
  console.log(`[Email] To: ${toEmailAddress}
Subject: ${subject}

${body}
`);
};
