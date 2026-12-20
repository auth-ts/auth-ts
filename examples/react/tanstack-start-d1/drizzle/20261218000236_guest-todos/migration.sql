CREATE TRIGGER `usersGuestMerged` AFTER UPDATE OF `primaryUserId` ON `users`
  FOR EACH ROW WHEN NEW.`type` = 'guest' AND NEW.`primaryUserId` IS NOT NULL
BEGIN
  UPDATE `todos` SET `userId` = NEW.`primaryUserId` WHERE `userId` = NEW.`id`;
END;
