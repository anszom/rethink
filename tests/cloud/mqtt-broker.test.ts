import { test } from 'node:test'
import assert from 'node:assert/strict'
import net, { type AddressInfo } from 'node:net'
import { once } from 'node:events'
import mqttConnection from 'mqtt-connection'
import { Broker } from '@/cloud/mqtt-broker'

test('a QoS 1 publish is acknowledged exactly once', async (t) => {
    const broker = new Broker()
    const server = net.createServer((socket) => broker.accept(socket)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const socket = net.connect((server.address() as AddressInfo).port, '127.0.0.1')
    t.after(() => {
        socket.destroy()
        server.close()
    })

    const client = mqttConnection(socket)
    const acks: number[] = []
    client.on('puback', (packet) => acks.push(packet.messageId!))
    client.publish({ topic: 'a/b', payload: 'x', qos: 1, messageId: 7, dup: false, retain: false })

    // the suback comes after everything the publish caused
    client.subscribe({ messageId: 8, subscriptions: [{ topic: 'c', qos: 0 }] })
    await once(client, 'suback')
    assert.deepEqual(acks, [7])
})
