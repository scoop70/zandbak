# RTL-SDR-configuratie

| Bestand | Doel | Installeren (Linux) |
|---|---|---|
| `blacklist-rtl-sdr.conf` | DVB-T-driver uitschakelen | `sudo cp blacklist-rtl-sdr.conf /etc/modprobe.d/` + herstart of `sudo rmmod dvb_usb_rtl28xxu` |
| `99-rtl-sdr.rules` | toegang zonder root | `sudo cp 99-rtl-sdr.rules /etc/udev/rules.d/ && sudo udevadm control --reload-rules && sudo udevadm trigger` |

`scripts/install-linux.sh` doet dit automatisch.

## Controleren

```bash
rtl_test -t            # stick gevonden? tuner R820T/R828D?
rtl_test -p 60         # PPM-afwijking meten (na ~1 min stabiel); alleen nodig bij goedkope sticks zonder TCXO
rtl_biast -b 1         # bias-tee aan (alleen RTL-SDR Blog V3/V4 + LNA in de mast!)
```

## Meerdere sticks

Geef elke stick een eigen serienummer, zodat de ADS-B-stick altijd dezelfde is:

```bash
rtl_eeprom -d 0 -s 00001090    # serienummer zetten (stick daarna opnieuw insteken)
```

Gebruik dat serienummer in de decoder: readsb `--device 00001090`, dump1090-fa `RECEIVER_SERIAL=00001090`.

## Windows

1. Steek de stick in, maar installeer **niet** de meegeleverde tv-driver.
2. Start **Zadig** (https://zadig.akeo.ie) → Options → *List All Devices* → kies *Bulk-In, Interface (Interface 0)* → driver **WinUSB** → *Replace Driver*.
3. Test met `rtl_test.exe -t` uit de rtl-sdr-release voor Windows.
