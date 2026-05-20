import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
} from '@nestjs/websockets';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';

// Clients connect to this namespace via Socket.io:
// ws://{host}:{port}/api/v1/ws?token={api_key}&user_id={userId}
@Injectable()
@WebSocketGateway({ namespace: '/api/v1/ws', cors: { origin: '*' } })
export class FilesGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  constructor(private readonly config: ConfigService) {}

  handleConnection(client: Socket): void {
    const apiKey = this.config.get<string>('AGENT_API_KEY', '');
    if (apiKey) {
      const token = client.handshake.query['token'] as string;
      if (token !== apiKey) {
        client.disconnect();
        return;
      }
    }
    client.data.userId = client.handshake.query['user_id'];
  }

  @SubscribeMessage('subscribe')
  handleSubscribe(
    @MessageBody() data: { file_id: string },
    @ConnectedSocket() client: Socket,
  ): void {
    client.join(`file:${data.file_id}`);
  }

  @SubscribeMessage('unsubscribe')
  handleUnsubscribe(
    @MessageBody() data: { file_id: string },
    @ConnectedSocket() client: Socket,
  ): void {
    client.leave(`file:${data.file_id}`);
  }

  emitProgress(fileId: string, progress: number, stage: string, message: string): void {
    this.server.to(`file:${fileId}`).emit('message', {
      type: 'progress',
      file_id: fileId,
      progress,
      stage,
      message,
    });
  }

  emitCompleted(fileId: string, itemCount: number, completedAt: string): void {
    this.server.to(`file:${fileId}`).emit('message', {
      type: 'completed',
      file_id: fileId,
      item_count: itemCount,
      completed_at: completedAt,
    });
  }

  emitError(fileId: string, errorCode: string, message: string): void {
    this.server.to(`file:${fileId}`).emit('message', {
      type: 'error',
      file_id: fileId,
      error_code: errorCode,
      message,
    });
  }
}
