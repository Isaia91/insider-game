const THEMED_CATEGORIES = {
  "Animaux": ["Lion", "Éléphant", "Pingouin", "Dauphin", "Perroquet", "Kangourou", "Girafe", "Serpent", "Chat", "Chien"],
  "Objets du quotidien": ["Parapluie", "Brosse à dents", "Téléphone", "Clé", "Ciseaux", "Lunettes", "Montre", "Valise", "Chaise", "Miroir"],
  "Lieux": ["Hôpital", "Plage", "Aéroport", "Bibliothèque", "Cinéma", "Cimetière", "Casino", "Prison", "Désert", "Montagne"],
  "Métiers": ["Pompier", "Boulanger", "Pilote", "Dentiste", "Pêcheur", "Espion", "Chirurgien", "Jardinier", "Policier", "Astronaute"],
  "Nourriture": ["Pizza", "Sushi", "Chocolat", "Fromage", "Baguette", "Croissant", "Glace", "Soupe", "Gâteau", "Omelette"]
};

const CATEGORIES = {
  "Tout mélangé": Object.values(THEMED_CATEGORIES).flat(),
  ...THEMED_CATEGORIES
};

module.exports = { CATEGORIES };
