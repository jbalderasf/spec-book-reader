import { Command, CommandRunner, Option } from 'nest-commander';
import chalk from 'chalk';

interface CommandOptions {
    force?: boolean;
}

// Ejemplo de uso: 
// npx nest start cli -- run task

@Command({
    name: 'run',
    description: 'Ejecuta una tarea específica',
    arguments: '<taskName>'
})
export class TaskCommand extends CommandRunner {
    async run(
        passedParam: string[],
        options: CommandOptions,
    ): Promise<void> {
        const taskName = passedParam[0];

        console.log(chalk.blue.bold(`\n🚀 Iniciando tarea: ${taskName}`));

        if (options.force) {
            console.log(chalk.red('⚠️ Modo forzado activado'));
        }

        // Aquí iría tu lógica de negocio inyectada por DI
        this.executeTask(taskName);
    }

    @Option({
        flags: '-f, --force',
        description: 'Fuerza la ejecución sin confirmación',
    })
    parseForce() {
        return true;
    }

    private executeTask(name: string) {
        console.log(chalk.green(`✅ Tarea "${name}" completada con éxito.`));
    }
}