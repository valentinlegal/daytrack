import { CopyButton, CopyStatus, type CopyWording, useCopy } from '../components/CopyCommands';
import { ExternalLink } from '../components/ExternalLink';
import { REPOSITORY } from '../version/versionApi';
import { RowLabel, SettingsCard, SettingsRow, SettingsSection } from './SettingsSection';

/**
 * Le message à coller chez le client MCP, qui en tire sa configuration. La commande vaut pour
 * l'installation du README, dont docker-compose.yml nomme le conteneur ; le README la redit.
 */
const MESSAGE =
    'Ajoutez un serveur MCP nommé «\u{a0}daytrack\u{a0}», pour tous mes projets. Il se lance avec\u{a0}: docker exec -i daytrack php bin/console mcp:server daytrack';

const WORDING: CopyWording = {
    copy: 'Copier le message',
    copied: 'Message copié',
    refused: 'Copie impossible\u{a0}: sélectionnez le message à la main.',
};

/**
 * La section Serveur MCP : le message se lit d'un bloc, dans une seule typographie, commande
 * comprise. Seule ou en chasse fixe, elle se prendrait pour une commande de terminal.
 */
export function McpServerSection() {
    const { copy, run } = useCopy();

    return (
        <SettingsSection
            id="reglages-mcp"
            title="Serveur MCP"
            explanation="Un agent IA compatible MCP peut remplir vos journées et les envoyer sur Jira."
        >
            <SettingsCard>
                <SettingsRow stack>
                    <RowLabel
                        label="Installation"
                        help={
                            'Collez ce message dans une conversation avec votre agent IA. Il\u{a0}ajoutera DayTrack à sa configuration.'
                        }
                    />
                    <p className="self-stretch rounded-2 border border-line bg-bg-sel p-3 text-sm leading-(--lh) text-ink select-all">
                        {MESSAGE}
                    </p>
                    <CopyButton
                        copied={copy?.state === 'copied'}
                        wording={WORDING}
                        onCopy={() => {
                            run(MESSAGE);
                        }}
                    />
                    <CopyStatus copy={copy} wording={WORDING} />
                    <p className="text-sm leading-(--lh) text-ink-2">
                        En cas de difficulté, consultez{' '}
                        <ExternalLink href={`${REPOSITORY}#aller-plus-loin`} label="le README" />.
                    </p>
                </SettingsRow>
            </SettingsCard>
        </SettingsSection>
    );
}
