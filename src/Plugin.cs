using System;
using Jellyflix.Lecteur.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyflix.Lecteur;

/// <summary>
/// Jellyflix Lecteur : Lecteur vidéo façon Netflix.
/// Ses scripts (dossier Web) sont chargés dans le client web par Jellyflix Core.
/// </summary>
public sealed class Plugin : BasePlugin<PluginConfiguration>
{
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
    }

    public override string Name => "Jellyflix Lecteur";

    public override Guid Id => Guid.Parse("3f31043b-46d1-43e0-ab7f-fc367c6b10cb");

    public override string Description => "Refonte du lecteur : passer l'intro / le générique, épisode suivant, écran de pause, double-clic ±10 s, vitesse, image, sous-titres, minuteur de sommeil, capture, Picture-in-Picture, raccourcis. Nécessite Jellyflix Core.";

    /// <summary>Ordre de chargement dans le bundle Jellyflix (Core = 0, Animations = 90).</summary>
    public int JellyflixOrder => 50;
}
