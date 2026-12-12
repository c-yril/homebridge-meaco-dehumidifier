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

## 1. Install

On the Homebridge machine:

    sudo npm --prefix /var/lib/homebridge install https://github.com/c-yril/homebridge-meaco-dehumidifier/archive/refs/heads/main.tar.gz

`/var/lib/homebridge` is the path for the official Raspberry Pi image and Linux
package. Other installs use a different plugin folder. Then restart Homebridge.

## 2. Add your dehumidifier

First pair it in the **Smart Life** app (2.4 GHz Wi-Fi), then close the app. It
leaves the Meaco app. Pairing it again later changes its local key.

Open the plugin's settings in the Homebridge UI. There are two ways in:

- **Use my Tuya developer account.** On https://iot.tuya.com create a cloud
  project (Central Europe data center for France) and link your Smart Life account
  to it under *Devices → Link App Account*. Enter the project's Access ID and
  Access Secret, then pick your dehumidifier. The credentials are sent only to
  Tuya and are not saved.
- **I already have the local key.** Enter the device ID and the local key. One way
  to get them is the `tinytuya wizard` command from
  [TinyTuya](https://github.com/jasonacox/tinytuya). Delete the `devices.json` and
  `tinytuya.json` files it writes once you are done: they hold your keys.

The screen then finds the dehumidifier on your network, tests the connection and
saves it. Restart Homebridge. Reserve the dehumidifier's IP address in your router
so it does not change.

If the test fails, close the Smart Life app (the device may allow only one local
connection). A dehumidifier already running in the plugin can fail the test for
the same reason.

### By hand

The screen writes this to `config.json`. `id`, `key` and `ip` are all required:

    "platforms": [
      {
        "platform": "MeacoDehumidifier",
        "devices": [
          { "name": "Dehumidifier", "id": "<device id>", "key": "<local key>", "ip": "192.168.1.20" }
        ]
      }
    ]

## Security

Control stays on your network. The plugin only accepts device data that decrypts
with the local key, and connects only to the IP address you saved, so another
machine on the network cannot redirect it. Protocol 3.3 devices have no message
authentication, so a captured message can be replayed. Anyone who can read your
Homebridge configuration can read the local key.
