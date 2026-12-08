// base implementation for devices with a AA...BB payload format
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { T2Multiplexer } from '../thinq2/multiplexer'
import T2Device from './t2_device'
import { txAck, ClipPayload, fromRxPacket } from '../thinq2/clip'
import crc16 from '@/util/crc16'

const FRAME_TYPE_ENVELOPE = 0x0a
const ENVELOPE_SEQ_OFFSET = 5
const ENVELOPE_INNER_TYPE_OFFSET = 10
const ENVELOPE_INNER_LEN_OFFSET = 11
// the envelope header, up to and including the 16-bit inner length; the cloud ignores anything shorter
const ENVELOPE_MIN_LEN = 13
const LONG_FRAME = 0xff

function shortChecksum(bytes: Buffer) {
    return (bytes.reduce((sum, byte) => sum + byte, 0) & 0xff) ^ 0x55
}

export default class AABBDevice extends T2Device {
    private readonly strictFraming: boolean

    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        // Ack every frame as the cloud would. Unacked, some appliances repeat each frame up to ten times and
        // the content sync never completes. Recommended: `true` for all new devices.
        autoAck: boolean,
        options?: { strictFraming: boolean },
    )
    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        mux: T2Multiplexer, // a custom protocol multiplexer
    )
    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        autoAckOrMux: boolean | T2Multiplexer,
        options?: { strictFraming: boolean },
    ) {
        const strictFraming = options?.strictFraming ?? false
        const mux =
            typeof autoAckOrMux === 'boolean' ? new AABBMultiplexer(thinq, autoAckOrMux, strictFraming) : autoAckOrMux
        super(HA, thinq, mux)
        this.strictFraming = strictFraming
    }

    // Short frames carry a one-byte total length. The checksum sums the header and payload
    // modulo 256, then XORs the result with 0x55.
    static frame(inner: Buffer): Buffer {
        const packet = Buffer.concat([Buffer.from([0xaa, inner.length + 4]), inner, Buffer.from([0x00, 0x00])])
        packet[packet.length - 2] = shortChecksum(packet.subarray(0, -2))
        packet[packet.length - 1] = 0xbb
        return packet
    }

    static unframe(buf: Buffer | undefined, strictFraming = false) {
        if (!buf || buf.length < 4 || buf[0] !== 0xaa || buf[buf.length - 1] !== 0xbb) return
        // Opt in once a device's framing is verified. Existing handlers expect permissive
        // decoding and receive the first CRC byte at the end of extended payloads.
        if (!strictFraming) return buf.subarray(2, -2)

        if (buf[1] === LONG_FRAME) {
            // AA FF carries a 16-bit big-endian total length after the class and type.
            // The big-endian CRC-16/XMODEM covers everything before the CRC and BB.
            if (buf.length < 9 || buf.readUInt16BE(4) !== buf.length) return
            if (crc16(buf.subarray(0, -3)) !== buf.readUInt16BE(buf.length - 3)) return
            return buf.subarray(2, -3)
        }

        if (buf.length < 6 || buf[1] !== buf.length || shortChecksum(buf.subarray(0, -2)) !== buf[buf.length - 2])
            return
        return buf.subarray(2, -2)
    }

    send(inner: Buffer) {
        this.send_packet(AABBDevice.frame(inner))
    }

    onData(buf: Buffer) {
        const inner = AABBDevice.unframe(buf, this.strictFraming)
        if (inner) this.processAABB(inner)
    }

    processAABB(buf: Buffer) {
        throw new Error('To be overriden')
    }

    // 0xEB/0xEC is a pattern used in nearly all AABB devices. Call this in your processAABB handler
    // `handler` will commonly be this.processStatus, so it is called with `this` bound.
    processCommonStatus(buf: Buffer, classByte: number, statusLength: number, handler: (status: Buffer) => void) {
        // XX EB [status block]
        if (buf[0] === classByte && buf[1] == 0xeb && buf.length === 2 + statusLength) {
            handler.call(this, buf.subarray(2))
            return true
        }

        // XX EC [previous block] [status block]
        if (buf[0] === classByte && buf[1] == 0xec && buf.length === 2 + statusLength * 2) {
            handler.call(this, buf.subarray(2 + statusLength))
            return true
        }

        return false
    }

    // Some appliances wrap the EB/EC records in an envelope instead; same `handler` contract as above.
    processEnvelopedStatus(buf: Buffer, classByte: number, statusLength: number, handler: (status: Buffer) => void) {
        // XX 0a [len16] [seq16] .. .. .. [EB/EC] [inner len16] [records]
        if (buf.length < ENVELOPE_MIN_LEN || buf[0] !== classByte || buf[1] !== FRAME_TYPE_ENVELOPE) return false

        const innerLen = buf.readUInt16BE(ENVELOPE_INNER_LEN_OFFSET)
        // Only legacy framing can leave a checksum byte after the records.
        const trailing = buf.length - ENVELOPE_MIN_LEN - innerLen
        if (trailing !== 0 && (this.strictFraming || trailing !== 1)) return false
        const records = buf.subarray(ENVELOPE_MIN_LEN, ENVELOPE_MIN_LEN + innerLen)

        const type = buf[ENVELOPE_INNER_TYPE_OFFSET]
        if (type === 0xeb && innerLen === statusLength) {
            handler.call(this, records)
            return true
        }

        if (type === 0xec && innerLen === statusLength * 2) {
            handler.call(this, records.subarray(statusLength))
            return true
        }

        return false
    }
}

// f0 00 <type> 04 [<seq16>], sent under the MQTT `ack` command. `00` in place of `04`, or `packet` in
// place of `ack`, stops the retransmits but leaves the content sync re-running every 5 s.
const CLOUD_ACK = [0xf0, 0x00]
const CLOUD_ACK_STATUS = 0x04

// Frame types the cloud does not ack: the appliance's own acks, the c3 heartbeat, and the eb/ec status
// records outside an envelope. Checked against the cloud, bridged as FAFXU22007 and Y_VB_Y___W.B32QEUK.
const UNACKED_TYPES = new Set([0x00, 0xc3, 0xeb, 0xec])

// This multiplexer adds automatic ack handling on top of the default implementation.
export class AABBMultiplexer extends T2Multiplexer {
    constructor(dev: Thinq2Device, autoAck: boolean, strictFraming = false) {
        super(dev)
        if (autoAck) {
            dev.on('rawPacket', (packet: ClipPayload) => {
                const buf = fromRxPacket(packet)
                // Share the decoder's checks so strict mode never ACKs a frame it rejects.
                const inner = AABBDevice.unframe(buf, strictFraming)
                if (buf && inner) this.ack(inner, !strictFraming && buf[1] === LONG_FRAME)
            })
        }
    }

    // Envelopes (<class> 0a ...) are acked by sequence number, whatever their delivery class; other
    // types by type.
    private ack(inner: Buffer, hasTrailingChecksumByte: boolean) {
        const type = inner[1]
        if (UNACKED_TYPES.has(type)) return
        let ackPayload

        if (type === FRAME_TYPE_ENVELOPE) {
            if (inner.length - (hasTrailingChecksumByte ? 1 : 0) < ENVELOPE_MIN_LEN) return
            const seq = inner.subarray(ENVELOPE_SEQ_OFFSET, ENVELOPE_SEQ_OFFSET + 2)
            ackPayload = [...CLOUD_ACK, type, CLOUD_ACK_STATUS, ...seq]
        } else {
            ackPayload = [...CLOUD_ACK, type, CLOUD_ACK_STATUS]
        }

        this.dev.sendRaw(txAck(AABBDevice.frame(Buffer.from(ackPayload))))
    }
}
