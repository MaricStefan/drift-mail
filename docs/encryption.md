# Encryption

Stemail speaks OpenPGP (PGP/MIME), so it works with Thunderbird, GnuPG and others. Open Settings, then Encryption keys, to create a key, import keys and back yours up.

- Encrypted mail hides the text, attachments and subject. Sender, recipients and time stay visible to mail servers.
- Private keys are encrypted with Windows DPAPI, like passwords. Mail decrypts without asking for a passphrase, so anyone using your Windows session can read it.
- Removing an account keeps its key on this computer, so old mail opens again if you add the account back. Delete keys on the keys screen first if you want them gone.
- A saved key is only as trustworthy as where it came from. Compare the fingerprint with the person over another channel.
- Search cannot look inside encrypted messages.
