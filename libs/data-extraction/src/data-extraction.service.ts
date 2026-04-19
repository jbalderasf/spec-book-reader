import { Injectable } from '@nestjs/common';

@Injectable()
export class DataExtractionService {
  extract(onProgress: (percentage: number) => void): Promise<{ success: boolean }> {
    return new Promise((resolve) => {
      let percentage = 0;

      const tick = () => {
        percentage += 10;
        onProgress(percentage);

        if (percentage >= 100) {
          resolve({ success: true });
        } else {
          setTimeout(tick, 2000);
        }
      };

      setTimeout(tick, 2000);
    });
  }
}
