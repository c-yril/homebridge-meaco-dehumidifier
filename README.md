# homebridge-meaco-dehumidifier

Controls a MeacoDry Arete Two dehumidifier from HomeKit over your local network.

HomeKit gets: power, target humidity (35–70 %, steps of 5), current humidity,
child lock, Laundry / Night / Purify switches, and a "Tank Full" contact sensor
(open = full).

## Automatic modes

Enabled by default:

- **23:00 to 08:00:** Night mode. At 08:00 it returns to Smart Humidity.
- **Daytime:** if humidity rises 5 points within 30 minutes and is above the
  target, it switches to Smart Laundry. It restores the previous mode once
  humidity is back down, or after 6 hours.

Night mode has priority, so laundry mode never starts overnight. The dehumidifier
is not switched on unless you enable `turnOn`. A mode you pick by hand stays until
the next night period or humidity rise. Times use the Homebridge machine's clock.

Change these per device under `automation` (`enabled`, `nightStart`, `nightEnd`,
`smartLaundry`, `humidityRise`, `riseMinutes`, `maxLaundryHours`, `turnOn`).

## 1. Get the device ID and local key (once)

1. Pair the dehumidifier in the **Smart Life** app (2.4 GHz Wi-Fi). It leaves the Meaco app.
2. On https://iot.tuya.com create a cloud project (Central Europe data center for
   France) and link your Smart Life account to it.
3. On a computer on the same network:

       python3 -m venv ~/tinytuya
       ~/tinytuya/bin/pip install tinytuya
       cd ~/tinytuya && bin/python -m tinytuya wizard

   It writes `devices.json` with the `id`, `key` and IP. The key is a secret.

Pairing the device again changes the key.

## 2. Install

Build the package from this folder, copy it to the Homebridge machine, then
install it there:

    npm ci && npm pack
    scp homebridge-meaco-dehumidifier-0.1.0.tgz <user>@homebridge.local:
    ssh <user>@homebridge.local
    sudo npm --prefix /var/lib/homebridge install ~/homebridge-meaco-dehumidifier-0.1.0.tgz

`/var/lib/homebridge` is the path for the official Raspberry Pi image and Linux
package. Other installs use a different plugin folder.

## 3. Configure

In the Homebridge UI open the plugin's settings, or add to `config.json`:

    "platforms": [
      {
        "platform": "MeacoDehumidifier",
        "devices": [
          { "name": "Dehumidifier", "id": "<device id>", "key": "<local key>" }
        ]
      }
    ]

Restart Homebridge. Giving the dehumidifier a fixed IP in your router and setting
`ip` avoids relying on automatic discovery.

The Tuya app can hold the only local connection the device allows. Close it if
the plugin cannot connect.
