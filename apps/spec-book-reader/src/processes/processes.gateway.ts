import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway({ cors: { origin: '*' } })
export class ProcessesGateway {
  @WebSocketServer()
  private readonly server: Server;

  broadcast(event: string, data: unknown): void {
    this.server.emit(event, data);
  }
}
